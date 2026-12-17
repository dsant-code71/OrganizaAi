-- Listas de tarefas do OrganizAI (modo autenticado).
-- Tarefa com list_id nulo pertence à lista fixa "Minhas tarefas".

create table if not exists public.task_lists (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  nome text not null check (char_length(nome) between 1 and 60),
  created_at timestamptz not null default now(),
  unique (id, user_id)
);

create index if not exists task_lists_user_idx
  on public.task_lists (user_id, created_at);

alter table public.task_lists enable row level security;

drop policy if exists task_lists_select on public.task_lists;
create policy task_lists_select on public.task_lists
  for select to authenticated
  using (public.is_ativo() and user_id = auth.uid());

drop policy if exists task_lists_insert on public.task_lists;
create policy task_lists_insert on public.task_lists
  for insert to authenticated
  with check (public.is_ativo() and user_id = auth.uid());

drop policy if exists task_lists_update on public.task_lists;
create policy task_lists_update on public.task_lists
  for update to authenticated
  using (public.is_ativo() and user_id = auth.uid())
  with check (public.is_ativo() and user_id = auth.uid());

drop policy if exists task_lists_delete on public.task_lists;
create policy task_lists_delete on public.task_lists
  for delete to authenticated
  using (public.is_ativo() and user_id = auth.uid());

grant select, insert, update, delete on public.task_lists to authenticated;
grant all on public.task_lists to service_role;

-- A chave composta impede ligar uma tarefa à lista de outro usuário.
alter table public.tasks add column if not exists list_id uuid;
alter table public.tasks drop constraint if exists tasks_list_fk;
alter table public.tasks add constraint tasks_list_fk
  foreign key (list_id, user_id)
  references public.task_lists (id, user_id) on delete cascade;

create index if not exists tasks_list_idx on public.tasks (list_id);
