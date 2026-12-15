-- =====================================================================
-- papel_escola.sql — o papel "escola" em perfis (Grade de Horário)
--
-- Conta de ESCOLA PARTICULAR que usa só a Grade de Horário (rota /horario).
-- O professor (admin) marca a conta como escola na tela Alunos.
--
-- ⚠️ A grade NÃO usa o banco: a planilha, a grade, as versões e a
-- disponibilidade ficam no navegador da escola. Este script só deixa o
-- perfil ter o papel 'escola'; não cria tabela nenhuma.
-- ⚠️ Esta policy perfil_proprio_update (papel = 'aluno') impede a escola de
-- editar o próprio nome; perfil_escola_nome.sql, rodado depois, troca essa
-- guarda por um trigger que limita o perfil ao nome e libera a escola.
-- ⚠️ As funções de e-mail automático filtram papel = 'aluno': a escola não
-- recebe boas-vindas nem lembrete de meta de estudo.
-- Pode rodar de novo.
-- =====================================================================

-- a restrição do papel, qualquer que seja o nome que ela ganhou no banco
do $$
declare r record;
begin
  for r in select conname from pg_constraint
            where conrelid = 'public.perfis'::regclass and contype = 'c'
              and pg_get_constraintdef(oid) ilike '%papel%'
  loop
    execute format('alter table public.perfis drop constraint %I', r.conname);
  end loop;
end $$;

alter table public.perfis add constraint perfis_papel_check
  check (papel in ('admin', 'aluno', 'escola'));

-- conferência: uma linha, com 'escola' na lista
select conname, pg_get_constraintdef(oid) as definicao
  from pg_constraint
 where conrelid = 'public.perfis'::regclass and contype = 'c'
   and pg_get_constraintdef(oid) ilike '%papel%';
