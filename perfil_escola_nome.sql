-- =====================================================================
-- perfil_escola_nome.sql — a pessoa edita só o próprio NOME em perfis
--
-- Antes: a policy perfil_proprio_update exigia papel = 'aluno' no WITH CHECK
-- — barrava a conta de ESCOLA e vigiava só o `papel`: o aluno podia alterar a
-- própria coluna `assinante` (vídeos de resolução) ou `email` pela API.
-- Agora a policy deixa editar a própria linha, e um trigger recusa qualquer
-- mudança fora de `nome` quando quem faz não é o professor (admin).
-- Compara a linha inteira (menos o nome): coluna nova que surja em `perfis`
-- já nasce protegida. O professor continua alterando papel/assinante.
-- Sem JWT (auth.uid() nulo: SQL Editor, service_role, trigger do auth) não
-- bloqueia.
--
-- Rodar DEPOIS de papel_escola.sql. Pode rodar de novo.
-- =====================================================================

-- versão anterior (só o papel), se já tiver rodado
drop trigger if exists trg_perfis_papel on public.perfis;
drop function if exists public.perfis_bloqueia_troca_de_papel();

create or replace function public.perfis_so_nome()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if (to_jsonb(new) - 'nome') is distinct from (to_jsonb(old) - 'nome')
     and auth.uid() is not null
     and not public.is_admin() then
    raise exception 'Só o nome do perfil pode ser alterado'
      using errcode = '42501';
  end if;
  return new;
end $$;

drop trigger if exists trg_perfis_so_nome on public.perfis;
create trigger trg_perfis_so_nome
  before update on public.perfis
  for each row execute function public.perfis_so_nome();

drop policy if exists "perfil_proprio_update" on public.perfis;
create policy "perfil_proprio_update" on public.perfis for update to authenticated
  using (id = auth.uid() or public.is_admin())
  with check (id = auth.uid() or public.is_admin());

-- conferência: a policy e o trigger existem
select 'policy' as tipo, policyname as nome from pg_policies
 where tablename = 'perfis' and policyname = 'perfil_proprio_update'
union all
select 'trigger', tgname from pg_trigger
 where tgrelid = 'public.perfis'::regclass and tgname = 'trg_perfis_so_nome';
