# Grade de Horário para escolas particulares — registro da construção

> Registro de quem constrói: o que foi feito, as decisões, o que falta e como
> continuar. É também o manual e a documentação técnica desta ferramenta, de
> propósito: **ela é um projeto SEPARADO do sistema de questões** e não aparece
> em `docs/` nem no site de questões. Esta pasta não vai ao ar.

## Situação em 2026-12-15

| item | estado |
|---|---|
| endereço | `https://matheusprospero.com.br/horarios/` — arquivos em `public/horarios/` (o `npm run deploy` os leva junto; o site de questões não os referencia) |
| código | na branch `claude/hopeful-fermi-ou4eib` — **não está na `main`**, **não publicado** |
| banco | **projeto Supabase separado** (só Auth, sem tabela). `public/horarios/config.js` tem a chave publicável; **falta a Project URL** |
| SQL a rodar | **nenhum no projeto da Grade.** No banco de questões, só `perfil_so_nome.sql` (fecha uma brecha antiga, independente da Grade) |
| ensaio `tools/testar-horario.cjs` | 31 de 31 |
| `npm run build` | passa |
| visto em produção, com o Supabase de verdade | **não** — o ensaio usa um Supabase de mentira |

### Para publicar, nesta ordem

1. **No projeto Supabase da Grade** (o separado): Authentication → Sign In /
   Providers → Email → **desligar o cadastro público** ("Allow new users to
   sign up"). Quem cria as contas das escolas é o dono: Authentication →
   Users → Add user (marcando o e-mail como confirmado).
2. Preencher `url` em `public/horarios/config.js` (Project Settings → API →
   Project URL). A chave publicável já está lá.
3. **No banco de questões**: rodar `perfil_so_nome.sql` no SQL Editor. A
   última consulta deve listar duas linhas, `policy` e `trigger`.
4. Juntar a branch à `main` e `npm run deploy` (publica em produção — só com
   autorização do dono).
5. Testar em aba anônima: `https://matheusprospero.com.br/horarios/` pede
   e-mail e senha; entrar com uma conta criada no passo 1; subir uma planilha.

## O pedido e as decisões (do dono, em 2026-12-15)

Levar a Grade de Horário do MAPA (SME Ribeirão Preto) para escolas
particulares, **sem o GPR**: a fonte é uma planilha que a escola sobe.

| pergunta | decisão |
|---|---|
| quem usa | **cada escola com login próprio**, em conta do projeto Supabase da Grade |
| onde fica | `matheusprospero.com.br/horarios` — **sem nenhuma referência no site de questões** (nem rota, nem menu, nem papel no banco dele) |
| banco | **projeto Supabase separado**; o de questões não sabe que a Grade existe |
| onde a grade fica | **só no navegador, por enquanto** — nada no Supabase |
| a planilha | **modelo proposto** (aba Aulas + aba Escola), baixado na própria tela |
| o que fica do MAPA | disponibilidade dos professores, edição à mão e fixar, versões gravadas, quadro por dia e Excel |
| o que sai | professor em outras escolas (ocupação confirmada/sugerida), aula de trânsito e "vai e volta", rodada da Secretaria, ano letivo da base, confirmação de horário, regra do PEB I (6-5-6-5-6) e conferência das Etapas |

## Como usar (o manual)

1. Entrar com o e-mail e a senha da escola. A conta só existe se o dono a
   criou; o botão **Sair** fica no canto superior direito.
2. **Baixar o modelo** e preencher a aba **Aulas**: uma linha por aula da
   turma — Turma, Turno (Manhã, Tarde ou Noite), Segmento, Disciplina,
   Professor, Aulas por semana e Regência ("Sim" para o professor polivalente
   da turma). Na aba **Escola**, o nome da escola e o ano letivo.
3. **Subir a planilha** (.xlsx ou .csv). A tela diz quantas turmas,
   professores e aulas entraram, e lista **cada linha que ficou de fora**, com
   o número dela e o motivo — e pergunta antes de montar sem elas.
4. Marcar a **disponibilidade** dos professores (não pode / prefere não), se
   houver.
5. **Gerar grade**. Ao fim, a tela pergunta se grava como **versão**.
6. Ajustar à mão: trocar aulas de lugar, **fixar** o que ficou bom e
   **Reacomodar o resto**; **Outra possibilidade** gera outra grade.
7. **Imprimir** ou **Exportar Excel** (turmas, quadro por dia e professores).

⚠️ **Tudo fica no navegador de quem usa**: a planilha, a grade, as versões e a
disponibilidade. Nada vai para o servidor. Em outro computador (ou depois de
limpar o navegador), é preciso subir a planilha de novo — e as versões
gravadas ficam só no computador onde foram gravadas.

⚠️ **O professor é reconhecido pelo NOME.** "Ana Souza" e "ana  souza" são a
mesma pessoa; "Ana S." é outra. Professor em branco é a aula **a atribuir**.

⚠️ **A mesma turma nos dois turnos** (integral) vira duas grades, uma por
turno: manhã e tarde são montadas juntas, dividindo os professores.

| parece defeito | o que é |
|---|---|
| "Acesso ainda não configurado" | o `config.js` está sem `url` (ou sem chave) |
| "E-mail ou senha incorretos" | a conta não existe no projeto da Grade — o cadastro público está desligado de propósito; o dono cria a conta |
| a escola "perdeu" a grade | ela fica no navegador: outro computador ou navegador limpo começa vazio |

## Como foi construído (o técnico)

### Classificação

`/horarios/` é **PÚBLICO** na lista fechada do `CLAUDE.md`: são arquivos
estáticos, servidos a qualquer visitante, e **não entregam dado nenhum**. A
ferramenta só inicia depois do login (`horarios-acesso.js`). ⚠️ **É uma
porta, não um cofre**: o código é público e a grade nunca vai ao servidor; a
conta serve para saber quem é cliente. Não trate o login como proteção de
dado, porque não há dado.

### Os dois bancos não se tocam

- O Supabase da Grade (URL e chave publicável em `config.js`) só tem Auth.
  A chave **publicável** é pública por desenho; a `secret`/`service_role`
  desse projeto **nunca** entra no repositório.
- O cliente usa `storageKey: 'horarios-auth'`: a sessão da Grade não se mistura
  com a do site de questões, que divide a mesma origem (`matheusprospero.com.br`).
- Pela mesma razão **nada vem de CDN com script**: ExcelJS 4.3.0 e supabase-js
  2.108.2 estão em `public/horarios/vendor/` (MIT ao lado). Só CSS
  (Bootstrap e Bootstrap Icons) vem do `cdn.jsdelivr.net`.
- Os dois sites compartilham o `localStorage` da origem; as chaves da Grade
  começam todas com `horarios_` (planilha, grade, versões, disponibilidade) e a
  sessão é `horarios-auth`.

### O motor é o do MAPA, sem edição

`public/horarios/horario-{regra,viabilidade,solver,auditoria,worker}.js` são
**cópias byte a byte** dos arquivos da raiz do repositório
`smedigital-desenv/mapa-sme` (branch `claude/adoring-ride-jhndq4`, commit
`c9af389`). Para servir aqui, o MAPA ganhou duas mudanças que não alteram nada
lá (os ensaios de lá passaram todos):

- o Worker com `?local=1` não carrega as regras do GPR e aceita
  `registros` prontos (`escolaDeRegistrosCompleta`, em `horario-regra.js`);
- um registro com `regencia: true` é regência sem depender do nome da
  disciplina.

⚠️ **Correção no motor se faz NO MAPA e se copia para cá.** Para conferir se
estão iguais: `cmp` de cada arquivo contra o do MAPA. Esse commit do MAPA
**ainda não foi publicado lá** (nem `develop` nem `main`).

### A tela é DERIVADA da do MAPA

`horario-escola.js` foi gerado a partir de `horario-pagina.js` do MAPA por um
script de transformação (fora do repositório) e depois teve o **código morto
retirado em 2026-12-15** (2982 → ~2250 linhas): estado do banco, confirmação
de horário, ocupação/sugestão/deslocamento de outras unidades, "ignorar outras
unidades" e versões no banco. ⚠️ Nas regiões retiradas, uma correção do MAPA
**não se aplica mais por cópia**; o resto (grade, edição, disponibilidade,
Excel) segue com os mesmos nomes de função. Ficam comentários do MAPA com
decisões da SME (nenhum nome de pessoa).

### Peças

| arquivo | o quê |
|---|---|
| `public/horarios/index.html` | a página (estilos do MAPA, sem cabeçalho da rede); carrega só `config.js` e `horarios-acesso.js` — o resto vem depois do login |
| `horarios-acesso.js` | a porta: formulário de login, sessão, botão Sair; carrega os scripts da grade na ordem depois de entrar |
| `config.js` | URL e chave publicável do projeto Supabase da Grade |
| `horario-planilha.js` | planilha (xlsx/csv) → registros do motor; o modelo para baixar |
| `horario-envio.js` | o quadro "Planilha da escola": lê, resume, lista as linhas recusadas, pergunta antes de montar sem elas |
| `horario-escola.js` | a tela |
| `tools/testar-horario.cjs` | o ensaio (`EXCELJS=<pasta do pacote exceljs@4.3.0> node tools/testar-horario.cjs`): leitura da planilha, a página com um Supabase de mentira (login errado e certo, subir, gerar, versão, Excel, recarregar com a sessão) e a página sem sessão |

### As regras da planilha (em `horario-planilha.js`)

- o cabeçalho é achado **pelo nome**, numa das 15 primeiras linhas, nunca por
  posição; as colunas aceitam sinônimos (`COLUNAS`);
- obrigatórias: Turma, Turno, Disciplina, Aulas por semana; Turno = Manhã,
  Tarde ou Noite (faixas M, T, N do motor);
- Segmento em branco é deduzido do nome da turma (1º–5º ano → F1, 6º–9º → F2,
  infantil → F1 infantil, série/médio → F2); sem pista, F2;
- regência = coluna "Sim" **ou** disciplina Regência/Polivalente/Magistério;
- professor identificado pelo **nome normalizado** (sem acento, caixa, espaços
  duplos); em branco = "a atribuir";
- a mesma turma em dois turnos vira duas turmas do motor (`Turma · Manhã`);
- linhas iguais (turma, turno, disciplina, professor) **somam**, com aviso;
- linha recusada volta em `erros` com o número na planilha e o motivo;
- `.xls` antigo é recusado com o pedido de salvar como `.xlsx`; limite 5 MB.

## O que falta / dívidas

- **Project URL** em `config.js` e as contas das escolas (passos 1 e 2 acima).
- **Publicar** e **ver em produção** com o Supabase de verdade: o ensaio usa um
  de mentira.
- **Sem "esqueci a senha"**: quem troca a senha é o dono, no painel do projeto.
- **Tudo no navegador**: a escola que troca de computador perde as versões e
  a disponibilidade. Levar ao Supabase exige tabelas com RLS por conta (grade,
  versões, disponibilidade) — foi deixado para depois, por decisão do dono. Aí
  o projeto separado ganha SQL próprio; hoje não tem nenhum.
- **Comentários do MAPA em `horario-escola.js`**: ficam as decisões da SME. A
  auditoria do motor ainda devolve contadores de outras unidades
  (`emOutraEscola`…), sempre zero aqui — a tela não os mostra.
- Bootstrap e Bootstrap Icons vêm do CDN (só CSS). Para zerar dependência
  externa, servir de `vendor/` também.
- Se a Grade um dia sair do domínio ou ganhar repositório próprio, a pasta
  `public/horarios/` se move inteira: não há acoplamento com o `src/`.
