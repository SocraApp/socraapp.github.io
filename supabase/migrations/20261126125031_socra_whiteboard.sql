alter table public.chats add unique (id, user_id);
alter table public.workspace_documents add foreign key (chat_id, user_id)
  references public.chats(id, user_id) on delete cascade;

create table public.socra_assets (
  id uuid primary key,
  chat_id uuid not null references public.chats(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 200),
  mime text not null check (mime in (
    'image/png', 'image/jpeg', 'image/webp', 'image/gif', 'application/pdf', 'text/plain'
  )),
  size_bytes integer not null check (size_bytes between 1 and 10485760),
  pdf_context jsonb check (pdf_context is null or
    (mime = 'application/pdf' and octet_length(pdf_context::text) <= 100000)),
  created_at timestamptz not null default now(),
  unique (chat_id, id)
);

alter table public.messages
  add column asset_ids uuid[] not null default '{}' check (cardinality(asset_ids) <= 4),
  add column plot jsonb,
  add column board_sources jsonb not null default '[]'::jsonb,
  add column in_reply_to uuid,
  add unique (chat_id, id),
  add unique (in_reply_to),
  add foreign key (chat_id, in_reply_to) references public.messages(chat_id, id) on delete cascade;

create table public.whiteboard_items (
  id uuid primary key default gen_random_uuid(),
  chat_id uuid not null references public.workspace_documents(chat_id) on delete cascade,
  kind text not null check (kind in ('note', 'sticky', 'file', 'frame', 'rectangle', 'ellipse', 'arrow', 'graph')),
  title text not null default '' check (char_length(title) <= 200),
  body text not null default '',
  x integer not null default 100,
  y integer not null default 100,
  width integer not null default 320 check (width between 20 and 3200),
  height integer not null default 220 check (height between 20 and 2200),
  asset_id uuid,
  anchor_id uuid,
  source_id uuid,
  target_id uuid,
  graph jsonb,
  assistant boolean not null default false,
  reply_id uuid,
  deleted boolean not null default false,
  revision integer not null default 0,
  created_at timestamptz not null default now(),
  unique (chat_id, id),
  check (x >= 0 and x + width <= 3200 and y >= 0 and y + height <= 2200),
  check ((kind = 'file') = (asset_id is not null)),
  check ((kind = 'graph') = (graph is not null)),
  check ((kind = 'arrow' and source_id is not null and target_id is not null and source_id <> target_id)
    or (kind <> 'arrow' and source_id is null and target_id is null)),
  check (anchor_id is null or (kind = 'sticky' and anchor_id <> id)),
  check (reply_id is null or (kind = 'sticky' and assistant)),
  foreign key (chat_id, asset_id) references public.socra_assets(chat_id, id),
  foreign key (chat_id, reply_id) references public.messages(chat_id, id) on delete cascade,
  foreign key (chat_id, anchor_id) references public.whiteboard_items(chat_id, id),
  foreign key (chat_id, source_id) references public.whiteboard_items(chat_id, id),
  foreign key (chat_id, target_id) references public.whiteboard_items(chat_id, id)
);

create function public.socra_whiteboard_revision() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.revision <> old.revision then
    raise exception 'This whiteboard item changed elsewhere.' using errcode = '40001';
  end if;
  new.revision := old.revision + 1;
  return new;
end;
$$;
revoke all on function public.socra_whiteboard_revision() from public, anon, authenticated;
create trigger socra_whiteboard_revision before update on public.whiteboard_items
for each row execute function public.socra_whiteboard_revision();

create index socra_assets_chat_order on public.socra_assets(chat_id, created_at);
create index whiteboard_items_active on public.whiteboard_items(chat_id, created_at) where not deleted;
create index whiteboard_asset_idx on public.whiteboard_items(chat_id, asset_id) where asset_id is not null;
create index whiteboard_anchor_idx on public.whiteboard_items(chat_id, anchor_id) where anchor_id is not null;
create index whiteboard_source_idx on public.whiteboard_items(chat_id, source_id) where source_id is not null;
create index whiteboard_target_idx on public.whiteboard_items(chat_id, target_id) where target_id is not null;
create index whiteboard_reply_idx on public.whiteboard_items(chat_id, reply_id) where reply_id is not null;
create index messages_chat_recent_idx on public.messages(chat_id, created_at desc, id desc);

-- Old URLs still resolve to the same workspace. Copy the original Markdown verbatim.
insert into public.whiteboard_items (id, chat_id, kind, title, body, width, height)
select doc.id, doc.chat_id, 'note', left(doc.title, 200), doc.content, 480, 340
from public.workspace_documents doc
join public.chats chat on chat.id = doc.chat_id and chat.user_id = doc.user_id
where doc.content <> '' or doc.title <> 'Untitled Document';

alter table public.socra_assets enable row level security;
alter table public.whiteboard_items enable row level security;

revoke all on public.socra_assets, public.whiteboard_items from anon, authenticated;
grant select, insert, delete on public.socra_assets to authenticated;
grant select, insert, update on public.whiteboard_items to authenticated;

create policy "Read own chat assets" on public.socra_assets for select to authenticated
  using (chat_id in (select id from public.chats where user_id = (select auth.uid())));
create policy "Register own chat assets" on public.socra_assets for insert to authenticated
  with check (chat_id in (select id from public.chats where user_id = (select auth.uid())));
create policy "Remove own chat assets" on public.socra_assets for delete to authenticated
  using (chat_id in (select id from public.chats where user_id = (select auth.uid())));

create policy "Read own whiteboard items" on public.whiteboard_items for select to authenticated
  using (chat_id in (select id from public.chats where user_id = (select auth.uid())));
create policy "Add own whiteboard items" on public.whiteboard_items for insert to authenticated
  with check (chat_id in (select id from public.chats where user_id = (select auth.uid())));
create policy "Update own whiteboard items" on public.whiteboard_items for update to authenticated
  using (chat_id in (select id from public.chats where user_id = (select auth.uid())))
  with check (chat_id in (select id from public.chats where user_id = (select auth.uid())));

-- Persist the reply and its optional comment as a single transaction under the user's RLS.
create function public.socra_save_reply(
  p_chat uuid, p_turn uuid, p_content text, p_metrics jsonb,
  p_plot jsonb, p_sources jsonb, p_anchor uuid, p_comment text
) returns uuid language plpgsql security invoker set search_path = '' as $$
declare
  reply uuid;
  anchor public.whiteboard_items%rowtype;
begin
  if not exists (select 1 from public.messages where id = p_turn and chat_id = p_chat and role = 'user') then
    raise exception 'Turn not found.';
  end if;
  insert into public.messages(chat_id, role, content, metrics, plot, board_sources, in_reply_to)
  values (p_chat, 'assistant', p_content, p_metrics, p_plot, p_sources, p_turn)
  on conflict (in_reply_to) do nothing returning id into reply;
  if reply is null then
    select id into reply from public.messages where in_reply_to = p_turn;
    return reply;
  end if;
  if p_anchor is not null and char_length(btrim(p_comment)) between 1 and 1000 then
    select * into anchor from public.whiteboard_items
    where id = p_anchor and chat_id = p_chat and not deleted and kind <> 'arrow';
    if found then
      insert into public.whiteboard_items(chat_id, kind, title, body, x, y, width, height, anchor_id, assistant, reply_id)
      values (p_chat, 'sticky', 'Socra comment', p_comment,
        case when anchor.x + anchor.width + 256 <= 3200 then anchor.x + anchor.width + 16
          when anchor.x >= 256 then anchor.x - 256 else anchor.x end,
        case when anchor.x + anchor.width + 256 <= 3200 or anchor.x >= 256 then least(anchor.y, 2040)
          when anchor.y + anchor.height + 176 <= 2200 then anchor.y + anchor.height + 16
          else greatest(0, anchor.y - 176) end,
        240, 160, anchor.id, true, reply);
      update public.workspace_documents set updated_at = now() where chat_id = p_chat;
    end if;
  end if;
  return reply;
end;
$$;
revoke all on function public.socra_save_reply(uuid,uuid,text,jsonb,jsonb,jsonb,uuid,text) from public, anon;
grant execute on function public.socra_save_reply(uuid,uuid,text,jsonb,jsonb,jsonb,uuid,text) to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('socra-attachments', 'socra-attachments', false, 10485760,
  array['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'application/pdf', 'text/plain']);

-- Paths use user/chat/asset. Delete is confined to the owner's prefix, even after chat deletion.
create policy "Read own Socra files" on storage.objects for select to authenticated
  using (bucket_id = 'socra-attachments' and (storage.foldername(name))[1] = (select auth.uid()::text));
create policy "Upload to own Socra chats" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'socra-attachments'
    and cardinality(storage.foldername(name)) = 2
    and (storage.foldername(name))[1] = (select auth.uid()::text)
    and (storage.foldername(name))[2] in (
      select id::text from public.chats where user_id = (select auth.uid())
    )
  );
create policy "Delete own Socra files" on storage.objects for delete to authenticated
  using (bucket_id = 'socra-attachments' and (storage.foldername(name))[1] = (select auth.uid()::text));
