-- =====================================================================
-- perfil_escola_nome.sql — a conta de ESCOLA edita o próprio nome
--
-- Antes: a policy perfil_proprio_update exigia papel = 'aluno' no WITH CHECK
-- — era o que impedia alguém de se promover, mas também barrava a escola.
-- Agora a policy deixa a pessoa editar a própria linha, e quem impede a
-- mudança de PAPEL é um trigger: só o professor (admin) altera `papel`.
-- A comparação é entre o papel ANTIGO e o NOVO — afrouxar só o check
-- deixaria o aluno se promover a admin.
-- Sem JWT (auth.uid() nulo: SQL Editor, service_role) o trigger não bloqueia.
--
-- Rodar DEPOIS de papel_escola.sql. Pode rodar de novo.
-- =====================================================================

create or replace function public.perfis_bloqueia_troca_de_papel()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.papel is distinct from old.papel
     and auth.uid() is not null
     and not public.is_admin() then
    raise exception 'Só o professor altera o papel da conta'
      using errcode = '42501';
  end if;
  return new;
end $$;

drop trigger if exists trg_perfis_papel on public.perfis;
create trigger trg_perfis_papel
  before update on public.perfis
  for each row execute function public.perfis_bloqueia_troca_de_papel();

drop policy if exists "perfil_proprio_update" on public.perfis;
create policy "perfil_proprio_update" on public.perfis for update to authenticated
  using (id = auth.uid() or public.is_admin())
  with check (id = auth.uid() or public.is_admin());

-- conferência: a policy e o trigger existem
select 'policy' as tipo, policyname as nome from pg_policies
 where tablename = 'perfis' and policyname = 'perfil_proprio_update'
union all
select 'trigger', tgname from pg_trigger
 where tgrelid = 'public.perfis'::regclass and tgname = 'trg_perfis_papel';
