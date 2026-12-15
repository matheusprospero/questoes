import { supabase } from './supabase'

// Lista os perfis cadastrados (visível apenas para admin, por RLS).
// Usado na tela de Alunos para acompanhar cadastros e coletar e-mails.
export async function listarAlunos() {
  const { data, error } = await supabase
    .from('perfis')
    .select('id, nome, email, papel, assinante, criado_em')
    .order('criado_em', { ascending: false })
  if (error) throw error
  return data ?? []
}

// Papel da conta: 'aluno' ou 'escola' (escola particular que usa a Grade de
// Horário). Só admin (RLS); o papel 'escola' exige papel_escola.sql no banco.
export async function definirPapel(id, papel) {
  if (!['aluno', 'escola'].includes(papel)) throw new Error('papel inválido')
  const { error } = await supabase
    .from('perfis')
    .update({ papel })
    .eq('id', id)
  if (error) throw error
}

// Liberar/retirar o acesso de assinante (vídeos de resolução). Só admin (RLS).
export async function definirAssinante(id, assinante) {
  const { error } = await supabase
    .from('perfis')
    .update({ assinante })
    .eq('id', id)
  if (error) throw error
}
