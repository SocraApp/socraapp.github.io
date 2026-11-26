alter table public.messages add column sticky_suggestion jsonb
  check (sticky_suggestion is null or (
    role = 'assistant'
    and jsonb_typeof(sticky_suggestion) = 'object'
    and coalesce(sticky_suggestion->>'anchorId', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and jsonb_typeof(sticky_suggestion->'text') is not distinct from 'string'
    and char_length(btrim(sticky_suggestion->>'text')) between 1 and 1000
  ));

create unique index socra_sticky_reply_unique
  on public.whiteboard_items(chat_id, reply_id) where reply_id is not null;

create function public.socra_save_suggested_reply(
  p_chat uuid, p_turn uuid, p_content text, p_metrics jsonb,
  p_plot jsonb, p_sources jsonb, p_anchor uuid, p_comment text
) returns uuid language plpgsql security invoker set search_path = '' as $$
declare
  reply uuid;
  suggestion jsonb;
begin
  if not exists (select 1 from public.messages where id = p_turn and chat_id = p_chat and role = 'user') then
    raise exception 'Turn not found.';
  end if;
  if p_anchor is not null and char_length(btrim(p_comment)) between 1 and 1000
    and p_sources @> jsonb_build_array(jsonb_build_object('itemId', p_anchor))
    and exists (select 1 from public.whiteboard_items where chat_id = p_chat and id = p_anchor
      and not deleted and kind <> 'arrow') then
    suggestion := jsonb_build_object('anchorId', p_anchor, 'text', btrim(p_comment));
  end if;

  insert into public.messages(chat_id, role, content, metrics, plot, board_sources, in_reply_to, sticky_suggestion)
  values (p_chat, 'assistant', p_content, p_metrics, p_plot, p_sources, p_turn, suggestion)
  on conflict (in_reply_to) do nothing returning id into reply;
  if reply is null then
    select id into reply from public.messages where in_reply_to = p_turn;
  end if;
  return reply;
end;
$$;
revoke all on function public.socra_save_suggested_reply(uuid,uuid,text,jsonb,jsonb,jsonb,uuid,text) from public, anon;
grant execute on function public.socra_save_suggested_reply(uuid,uuid,text,jsonb,jsonb,jsonb,uuid,text) to authenticated;

-- Keep existing Edge deployments compatible while disabling automatic board writes.
create or replace function public.socra_save_reply(
  p_chat uuid, p_turn uuid, p_content text, p_metrics jsonb,
  p_plot jsonb, p_sources jsonb, p_anchor uuid, p_comment text
) returns uuid language sql security invoker set search_path = '' as $$
  select public.socra_save_suggested_reply(p_chat, p_turn, p_content, p_metrics, p_plot, p_sources, null, null);
$$;

create function public.socra_place_sticky(p_reply uuid)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  reply public.messages%rowtype;
  anchor public.whiteboard_items%rowtype;
  sticky public.whiteboard_items%rowtype;
  suggested_anchor uuid;
  comment_text text;
begin
  select * into reply from public.messages where id = p_reply and role = 'assistant';
  if not found or reply.sticky_suggestion is null then
    return jsonb_build_object('status', 'unavailable');
  end if;

  -- A dismissed suggestion stays dismissed across retries and reloads.
  select * into sticky from public.whiteboard_items where chat_id = reply.chat_id and reply_id = p_reply;
  if found then
    return jsonb_build_object('status', case when sticky.deleted then 'dismissed' else 'placed' end, 'id', sticky.id);
  end if;

  suggested_anchor := (reply.sticky_suggestion->>'anchorId')::uuid;
  comment_text := reply.sticky_suggestion->>'text';
  if not (reply.board_sources @> jsonb_build_array(jsonb_build_object('itemId', suggested_anchor))) then
    return jsonb_build_object('status', 'unavailable');
  end if;

  select * into anchor from public.whiteboard_items where id = suggested_anchor and chat_id = reply.chat_id
    and not deleted and kind <> 'arrow' for share;
  if not found then
    return jsonb_build_object('status', 'unavailable');
  end if;

  insert into public.whiteboard_items(chat_id, kind, title, body, x, y, width, height, anchor_id, assistant, reply_id)
  values (reply.chat_id, 'sticky', 'Socra comment', comment_text,
    case when anchor.x + anchor.width + 256 <= 3200 then anchor.x + anchor.width + 16
      when anchor.x >= 256 then anchor.x - 256 else anchor.x end,
    case when anchor.x + anchor.width + 256 <= 3200 or anchor.x >= 256 then least(anchor.y, 2040)
      when anchor.y + anchor.height + 176 <= 2200 then anchor.y + anchor.height + 16
      else greatest(0, anchor.y - 176) end,
    240, 160, anchor.id, true, p_reply)
  on conflict (chat_id, reply_id) where reply_id is not null do nothing returning * into sticky;

  if found then
    update public.workspace_documents set updated_at = now() where chat_id = reply.chat_id;
  else
    select * into sticky from public.whiteboard_items where chat_id = reply.chat_id and reply_id = p_reply;
  end if;
  return jsonb_build_object('status', case when sticky.deleted then 'dismissed' else 'placed' end, 'id', sticky.id);
end;
$$;
revoke all on function public.socra_place_sticky(uuid) from public, anon;
grant execute on function public.socra_place_sticky(uuid) to authenticated;
