-- Blank legacy documents also get a first Note. New boards use Untitled Whiteboard.
insert into public.whiteboard_items (id, chat_id, kind, title, body, width, height)
select doc.id, doc.chat_id, 'note', 'Note', doc.content, 480, 340
from public.workspace_documents doc
where doc.title = 'Untitled Document'
on conflict (id) do nothing;

create index messages_reply_chat_idx on public.messages(chat_id, in_reply_to);
create index whiteboard_items_chat_idx on public.whiteboard_items(chat_id);
