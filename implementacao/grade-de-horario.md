# Grade de Horário para escolas particulares — registro da construção

> Registro de quem constrói: o que foi feito, as decisões, o que falta e como
> continuar. O funcionamento e o uso estão em `docs/DOCUMENTACAO-TECNICA.md`
> (§3, "A Grade de Horário") e `docs/MANUAL-DO-USUARIO.md` (§14).
> Esta pasta não vai ao ar.

## Situação em 2026-12-15

| item | estado |
|---|---|
| código | na branch `claude/adoring-ride-jhndq4` (commits `fee8f62` e `4e55631`) — **não está na `main`** |
| `papel_escola.sql` | escrito e testado num Postgres local; **não rodado** no Supabase |
| publicação (`npm run deploy`) | **não feita** |
| ensaio `tools/testar-horario.cjs` | 28 de 28 |
| `npm run build` | passa |
| visto logado, dentro do React | **não** — o ambiente da construção não tinha o `.env` do Supabase. O ensaio abre a ferramenta numa moldura da mesma origem, como a rota faz, mas sem o `AppLayout` nem o login |

### Para publicar, nesta ordem

1. Rodar `papel_escola.sql` no Supabase → SQL Editor. A última consulta deve
   mostrar uma linha com `'escola'` na lista.
2. Juntar a branch à `main`.
3. `npm run deploy` (publica em produção — só com autorização do dono).
4. Testar em aba anônima: marcar uma conta como escola em **Alunos → Tornar
   escola**, entrar com ela e conferir que vê só **Grade de Horário**.

## O pedido e as decisões (do dono, em 2026-12-15)

Levar a Grade de Horário do MAPA (SME Ribeirão Preto) para esta plataforma,
para escolas particulares, **sem o GPR**: a fonte é uma planilha que a escola
sobe.

| pergunta | decisão |
|---|---|
| quem usa | **cada escola com login próprio** — papel novo `escola`, marcado pelo professor |
| onde a grade fica | **só no navegador, por enquanto** — nada no Supabase |
| a planilha | **modelo proposto** (aba Aulas + aba Escola), baixado na própria tela |
| o que fica do MAPA | disponibilidade dos professores, edição à mão e fixar, versões gravadas, quadro por dia e Excel |
| o que sai | professor em outras escolas (ocupação confirmada/sugerida), aula de trânsito e "vai e volta", rodada da Secretaria, ano letivo da base, regra do PEB I (6-5-6-5-6) e conferência das Etapas |

## Como foi construído

### O motor é o do MAPA, sem edição

`public/horario/horario-{regra,viabilidade,solver,auditoria,worker}.js` são
**cópias byte a byte** dos arquivos da raiz do repositório
`smedigital-desenv/mapa-sme` (branch `claude/adoring-ride-jhndq4`, commit
`c9af389`). Para servir aqui, o MAPA ganhou duas mudanças que não alteram nada
lá (os ensaios de lá passaram todos):

- o Worker com `?local=1` não carrega as regras do GPR e aceita
  `registros` prontos (`escolaDeRegistrosCompleta`, em `horario-regra.js`);
- um registro com `regencia: true` é regência sem depender do nome da
  disciplina.

⚠️ **Correção no motor se faz NO MAPA e se copia para cá.** Duas cópias
editadas em separado passam a discordar em silêncio. Para conferir se estão
iguais: `cmp` de cada arquivo contra o do MAPA.
⚠️ Esse commit do MAPA **ainda não foi publicado lá** (nem `develop` nem
`main`). Ele não muda o comportamento do MAPA, mas convém publicá-lo para as
duas cópias terem a mesma origem.

### A tela é DERIVADA da do MAPA

`public/horario/horario-escola.js` foi gerado a partir de
`horario-pagina.js` do MAPA por um script de transformação (cortes ancorados em
marcadores exatos): sai a base do GPR, o banco (vira "função não existe", e a
tela segue pelo caminho do navegador que o MAPA já tinha), o ano letivo da
base, a rodada da Secretaria e a barra de confirmação; o Worker é chamado com
`?local=1` e recebe `registros`. O script ficou fora do repositório.

⚠️ O **código morto foi retirado em 2026-12-15** (2982 → ~2250 linhas): o
estado do banco, a confirmação de horário, a ocupação e a sugestão de outras
unidades, o deslocamento/trânsito, o "ignorar outras unidades" e as versões no
banco (as versões agora moram só no navegador). Junto saíram a barra
`#confBarra`, o `#semOutrasWrap` e o CSS dessas peças em `index.html`. O
arquivo **ainda guarda comentários do MAPA** (decisões da SME, nomes de
escolas da rede; nenhum nome de pessoa). ⚠️ Consequência: nas regiões
retiradas, uma correção do MAPA **não se aplica mais por cópia** — o trecho
correspondente aqui não existe; o resto (grade, edição, disponibilidade,
Excel) segue com os mesmos nomes de função do MAPA.

### Peças novas

| arquivo | o quê |
|---|---|
| `public/horario/horario-planilha.js` | planilha (xlsx/csv) → registros do motor; o modelo para baixar |
| `public/horario/horario-envio.js` | o quadro "Planilha da escola": lê, resume, lista as linhas recusadas, pergunta antes de montar sem elas |
| `public/horario/index.html` | a página (estilos do MAPA, sem cabeçalho da rede); fora da moldura não monta nada |
| `public/horario/vendor/exceljs-4.3.0.min.js` | ExcelJS servido do próprio site (a página roda na origem da sessão do Supabase) |
| `src/pages/horario/GradeHorario.jsx` | a rota `/horario`: a moldura |
| `RotaProtegida escolaOuAdmin`, `isEscola` (AuthContext), menu "Escola" e redirecionamento no `AppLayout`, botão "Tornar escola" em Alunos, `definirPapel` em `alunos.js` | o papel `escola` |
| `papel_escola.sql` | o papel `escola` em `perfis.papel` |
| `tools/testar-horario.cjs` | o ensaio (`EXCELJS=<pasta do pacote exceljs@4.3.0> node tools/testar-horario.cjs`) |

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

- **Publicar** (os quatro passos acima).
- **Ver a tela logada** dentro do React (altura da moldura, menu da conta de
  escola, redirecionamento de `/` para `/horario`).
- ~~A conta de escola não edita o próprio nome~~ — resolvido em 2026-12-15 por
  `perfil_escola_nome.sql` (trigger `trg_perfis_so_nome` recusa mudança fora de
  `nome` se não for admin; a policy passa a exigir só `id = auth.uid()` ou
  admin). Testado num Postgres local (8 casos: escola e aluno editam o nome;
  papel, assinante, email e nome+assinante juntos são recusados; admin muda
  papel/assinante; sem JWT passa; script roda duas vezes). **Não rodado** no
  Supabase —
  rodar DEPOIS de `papel_escola.sql`. Ver a conta de escola salvando o nome em
  produção ainda está por fazer.
- Achado e **corrigido no mesmo script**: antes, o aluno podia alterar a própria
  coluna `assinante` (e `email`) pela API — o check só vigiava `papel`. Por
  isso o trigger é por linha inteira, não por coluna: o revoke/grant por coluna
  quebraria as telas do professor (Alunos), que também são `authenticated`.
- **Tudo no navegador**: a escola que troca de computador perde as versões e
  a disponibilidade. Levar ao Supabase exige tabelas com RLS por conta (grade,
  versões, disponibilidade) — foi deixado para depois, por decisão do dono.
- **Comentários do MAPA em `horario-escola.js`**: o código morto saiu
  (2026-12-15); ficam os comentários com decisões da SME e o motor lido
  pelo `?local=1`. Limpá-los é só redação, sem risco, mas apaga a história de
  por que cada regra existe. A auditoria do motor ainda devolve contadores de
  outras unidades (`emOutraEscola`…), sempre zero aqui — a tela não os mostra.
- Bootstrap e Bootstrap Icons vêm do CDN (`cdn.jsdelivr.net`) — só CSS, sem
  script. Se quiser zerar dependência externa, servir também de `vendor/`.
- A página aberta direto (`/horario/index.html`) só avisa e não monta nada —
  é conforto, não segurança: o repositório é público e não há dado nos
  arquivos.
