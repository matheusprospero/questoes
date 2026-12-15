#!/usr/bin/env node
'use strict';
/* =====================================================================
 * tools/testar-horario.cjs  —  o ensaio da Grade de Horário (escolas particulares)
 *
 *   EXCELJS=<pasta do pacote exceljs@4.3.0> node tools/testar-horario.cjs
 *
 * Sem rede e sem dado real: a planilha é INVENTADA aqui, com nomes fictícios.
 * 1. a leitura da planilha, sem navegador (horario-planilha.js);
 * 2. a página (/horarios/) num Chromium: a porta de login (com um Supabase
 *    de mentira), depois sobe a planilha, gera, grava versão, exporta;
 * 3. sem sessão, a página só mostra a porta e a ferramenta não carrega.
 *
 * ⚠️ O ExcelJS vem do CDN na página; aqui ele é servido do pacote local
 * (EXCELJS). Sem a variável, o ensaio diz que pulou — não é aprovação.
 * ===================================================================== */
const fs = require('fs');
const path = require('path');
const http = require('http');

const RAIZ = path.join(__dirname, '..', 'public');
const EXCELJS = process.env.EXCELJS || '';
let certas = 0, falhas = 0;
function conferir(nome, obtido, esperado) {
  const ok = JSON.stringify(obtido) === JSON.stringify(esperado);
  if (ok) { certas++; console.log('  ok    ' + nome); }
  else { falhas++; console.log('  FALHA ' + nome + '\n        obtido:   ' + JSON.stringify(obtido)
    + '\n        esperado: ' + JSON.stringify(esperado)); }
}

/* ── 1. a leitura, sem navegador ── */
console.log('\n1. A planilha vira a lista de aulas');
global.window = global;
require(path.join(RAIZ, 'horarios', 'horario-planilha.js'));
const P = global.MapaHorarioPlanilha;
const cab = ['Turma', 'Turno', 'Segmento', 'Disciplina', 'Professor', 'Aulas por semana', 'Regência'];
const r1 = P.lerLinhas([
  ['Planilha da escola'],              // um título acima do cabeçalho
  cab,
  ['1º ano A', 'Manhã', 'Fundamental I', 'Regência', 'Ana Souza', 20, 'Sim'],
  ['1º ano A', 'manha', '', 'Inglês', 'Bruno Lima', '2', ''],
  ['1º ano A', 'Manhã', '', 'Inglês', 'bruno  lima', 1, ''],      // repete: soma
  ['', '', '', '', '', '', ''],                                    // em branco: ignora
  ['6º ano A', 'Madrugada', '', 'Matemática', 'Fábio', 5, ''],    // turno ruim
  ['6º ano A', 'Tarde', '', 'Matemática', 'Fábio', 'cinco', ''],  // número ruim
  ['6º ano A', 'Tarde', '', 'Ciências', '', 3, ''],                // sem professor: a atribuir
  ['Integral B', 'Manhã', 'Educação Infantil', 'Polivalente', 'Gil', 10, ''],
  ['Integral B', 'Tarde', 'Educação Infantil', 'Polivalente', 'Gil', 10, '']
], { escola: 'Escola Teste', ano: 2027 });
conferir('acha o cabeçalho abaixo de um título, e lê 5 aulas (a repetida soma)', r1.regs.length, 5);
conferir('as duas linhas ruins voltam com o número e o motivo',
  r1.erros.map(e => [e.linha, /turno/.test(e.motivo) ? 'turno' : /aulas/.test(e.motivo) ? 'aulas' : e.motivo]),
  [[7, 'turno'], [8, 'aulas']]);
const ing = r1.regs.find(r => r.disciplina === 'Inglês');
conferir('o mesmo professor com outra grafia é a mesma pessoa, e as linhas repetidas somam',
  [ing.carga, ing.prof, ing.nome], [3, 'P:BRUNO LIMA', 'Bruno Lima']);
conferir('e a tela é avisada de que somou', r1.avisos.some(a => /somadas/.test(a)), true);
conferir('a regência marcada (Sim) e a reconhecida pelo nome (Polivalente)',
  r1.regs.filter(r => r.regencia).map(r => r.turma).sort(), ['1º ano A', 'Integral B · Manhã', 'Integral B · Tarde']);
conferir('a turma nos dois turnos vira duas grades; a de um turno fica com o nome dado',
  [...new Set(r1.regs.map(r => r.turma))].sort(), ['1º ano A', '6º ano A', 'Integral B · Manhã', 'Integral B · Tarde']);
conferir('o segmento sai do nome quando a coluna está vazia (1º ano → F1, 6º ano → F2)',
  [r1.regs.find(r => r.turma === '1º ano A').segmento, r1.regs.find(r => r.turma === '6º ano A').segmento], ['F1', 'F2']);
conferir('a aula sem professor entra "a atribuir" (prof nulo)', r1.regs.find(r => r.disciplina === 'Ciências').prof, null);
conferir('o turno vira a faixa do motor (M, T)', [...new Set(r1.regs.map(r => r.turno))].sort(), ['M', 'T']);
const r2 = P.lerLinhas([['Turma', 'Professor'], ['1º A', 'X']], {});
conferir('sem as colunas obrigatórias, a planilha é recusada dizendo quais faltam',
  /Disciplina/.test(r2.erros[0].motivo) && r2.regs.length === 0, true);
conferir('o CSV do Excel em português (ponto e vírgula, aspas) é lido',
  P.lerCsv('Turma;Turno;Disciplina;Professor;Aulas\n"1º A";Manhã;"Arte; música";Ana;2\n')[1], ['1º A', 'Manhã', 'Arte; música', 'Ana', '2']);

/* a planilha do ensaio de navegador: 2 turmas de manhã (Fund I, 25 aulas
 * cada) e 2 à tarde (Fund II, 25 cada), com professores que atravessam os
 * turnos, mais uma linha ruim */
function linhasDaEscola() {
  const L = [cab];
  for (const t of ['1º ano A', '2º ano A']) {
    const reg = t === '1º ano A' ? 'Ana Souza' : 'Bia Torres';
    L.push([t, 'Manhã', 'Fundamental I', 'Regência', reg, 20, 'Sim'],
           [t, 'Manhã', 'Fundamental I', 'Inglês', 'Bruno Lima', 2, ''],
           [t, 'Manhã', 'Fundamental I', 'Educação Física', 'Carla Dias', 2, ''],
           [t, 'Manhã', 'Fundamental I', 'Arte', 'Diego Reis', 1, '']);
  }
  for (const t of ['6º ano A', '7º ano A']) {
    L.push([t, 'Tarde', 'Fundamental II', 'Português', 'Elisa Prado', 6, ''],
           [t, 'Tarde', 'Fundamental II', 'Matemática', 'Fábio Nunes', 6, ''],
           [t, 'Tarde', 'Fundamental II', 'Inglês', 'Bruno Lima', 3, ''],
           [t, 'Tarde', 'Fundamental II', 'Ciências', '', 4, ''],
           [t, 'Tarde', 'Fundamental II', 'História', 'Gil Ramos', 3, ''],
           [t, 'Tarde', 'Fundamental II', 'Geografia', 'Gil Ramos', 3, '']);
  }
  L.push(['8º ano A', 'Madrugada', '', 'Arte', 'Diego Reis', 2, '']);
  return L;
}

async function principal() {
  if (!EXCELJS) {
    console.log('\n(2 e 3 pulados: sem EXCELJS=<pasta do pacote exceljs@4.3.0> — não é aprovação)');
    return;
  }
  const ExcelJS = require(EXCELJS);
  const tmp = fs.mkdtempSync(path.join(require('os').tmpdir(), 'horario-'));
  const arq = path.join(tmp, 'escola-teste.xlsx');
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Aulas');
  linhasDaEscola().forEach(l => ws.addRow(l));
  const we = wb.addWorksheet('Escola');
  we.addRow(['Nome da escola', 'Escola Teste']); we.addRow(['Ano letivo', 2027]);
  await wb.xlsx.writeFile(arq);
  const libExcel = fs.readFileSync(path.join(EXCELJS, 'dist', 'exceljs.min.js'));

  const tipos = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
  const srv = http.createServer((rq, rs) => {
    const u = decodeURIComponent(rq.url.split('?')[0]);
    /* o Supabase de mentira: só o que a porta usa (entrar e conferir a conta) */
    if (u === '/horarios/config.js') {
      rs.writeHead(200, { 'content-type': 'text/javascript' });
      return rs.end(`window.HORARIOS_CONFIG = { url: 'http://127.0.0.1:${srv.address().port}/sb', anonKey: 'chave-de-teste' };`);
    }
    if (u === '/sb/auth/v1/token') {
      let corpo = '';
      return rq.on('data', c => corpo += c).on('end', () => {
        const dados = JSON.parse(corpo || '{}');
        if (dados.password !== 'senha-certa') {
          rs.writeHead(400, { 'content-type': 'application/json' });
          return rs.end(JSON.stringify({ code: 400, error_code: 'invalid_credentials', msg: 'Invalid login credentials' }));
        }
        const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
        const agora = Math.floor(Date.now() / 1000);
        const usuario = { id: '00000000-0000-0000-0000-000000000009', aud: 'authenticated', role: 'authenticated',
                          email: dados.email, app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() };
        rs.writeHead(200, { 'content-type': 'application/json' });
        rs.end(JSON.stringify({ access_token: b64({ alg: 'HS256' }) + '.' + b64({ sub: usuario.id, exp: agora + 3600 }) + '.x',
          token_type: 'bearer', expires_in: 3600, expires_at: agora + 3600, refresh_token: 'r', user: usuario }));
      });
    }
    if (u === '/sb/auth/v1/user') {
      rs.writeHead(200, { 'content-type': 'application/json' });
      return rs.end(JSON.stringify({ id: '00000000-0000-0000-0000-000000000009', aud: 'authenticated',
        role: 'authenticated', email: 'escola@exemplo.com', app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() }));
    }
    let alvo = path.join(RAIZ, u);
    if (alvo.startsWith(RAIZ) && fs.existsSync(alvo) && fs.statSync(alvo).isDirectory()) alvo = path.join(alvo, 'index.html');
    if (!alvo.startsWith(RAIZ) || !fs.existsSync(alvo)) { rs.writeHead(404); return rs.end(); }
    rs.writeHead(200, { 'content-type': tipos[path.extname(alvo)] || 'application/octet-stream' });
    rs.end(fs.readFileSync(alvo));
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const { chromium } = require('playwright');
  const nav = await chromium.launch();
  const ctx = await nav.newContext({ acceptDownloads: true, viewport: { width: 1440, height: 1000 } });
  const erros = [];
  /* o ExcelJS vem do próprio site (vendor/); se a página voltar ao CDN, o
   * ensaio quebra aqui, de propósito */
  await ctx.route(/cdnjs\.cloudflare\.com/, r => r.abort());
  void libExcel;
  await ctx.route(/cdn\.jsdelivr\.net/, r => r.fulfill({ contentType: 'text/css', body: '' }));
  const pg = await ctx.newPage();
  pg.on('pageerror', e => erros.push(String(e.message)));

  console.log('\n2. A porta de login e a ferramenta');
  await pg.goto(base + '/horarios/');
  const fr = pg;
  await fr.waitForSelector('#acessoForm');
  conferir('antes de entrar, só a porta: a ferramenta não carrega',
    [await fr.$eval('#arqPlanilha', e => e.offsetParent === null), await fr.evaluate(() => typeof window.MapaHorarioEscola)],
    [true, 'undefined']);
  await fr.fill('#acessoEmail', 'escola@exemplo.com');
  await fr.fill('#acessoSenha', 'senha-errada');
  await fr.click('#acessoEntrar');
  await fr.waitForFunction(() => document.querySelector('#acessoErro').textContent.length > 0);
  conferir('senha errada: a porta diz e continua fechada',
    [await fr.$eval('#acessoErro', e => e.textContent), await fr.evaluate(() => typeof window.MapaHorarioEscola)],
    ['E-mail ou senha incorretos.', 'undefined']);
  await fr.fill('#acessoSenha', 'senha-certa');
  await fr.click('#acessoEntrar');
  await fr.waitForSelector('#acessoBarra');
  await fr.waitForFunction(() => document.querySelector('#selUni') && document.querySelector('#selUni').textContent.trim() !== '');
  conferir('entrou: a barra mostra a conta e a ferramenta abre', await fr.$eval('#acessoBarra', e => /escola@exemplo\.com/.test(e.textContent)), true);
  conferir('abre com o convite a subir a planilha, e sem gerar nada',
    [await fr.$eval('#selUni', s => s.textContent.trim()), await fr.$eval('#btnGerar', b => b.disabled)],
    ['suba a planilha da escola', true]);
  pg.once('dialog', d => d.accept());           // a linha ruim: monta sem ela
  await fr.setInputFiles('#arqPlanilha', arq);
  await fr.waitForFunction(() => /Escola Teste/.test(document.querySelector('#planResumo').textContent));
  const res = await fr.$eval('#planResumo', e => e.textContent);
  conferir('o resumo diz a escola, as turmas e os professores', /4 turma\(s\), 8 professor\(es\)/.test(res), true);
  conferir('e a linha que ficou de fora, com o número e o motivo', /linha 22: turno "Madrugada"/.test(res), true);
  conferir('a aula sem professor é dita como "a atribuir"', /8 a atribuir/.test(res), true);
  await fr.waitForFunction(() => !document.querySelector('#detDisp').hidden, null, { timeout: 30000 });
  conferir('a disponibilidade dos professores aparece com os 8 nomes',
    await fr.$$eval('.dp-item', b => b.length), 8);
  await fr.selectOption('#selMs', '10000');
  await fr.click('#btnGerar');
  await fr.waitForFunction(() => /pronto em/.test(document.querySelector('#prog').textContent)
    && document.querySelector('#saida .hr-aud'), null, { timeout: 90000 });
  conferir('a grade sai válida', /a grade tem problema/.test(await fr.$eval('#prog', e => e.textContent)), false);
  const conf = await fr.$$eval('#saida .hr-aud tr', trs => Object.fromEntries(trs.map(tr =>
    [tr.children[0].textContent.trim(), tr.children[1].textContent.trim()])));
  conferir('nenhum professor em duas turmas ao mesmo tempo', conf['professor em duas turmas ao mesmo tempo'], '0');
  conferir('as abas: Turmas da manhã e da tarde, quadro por dia e professores',
    await fr.$$eval('.hr-aba[data-aba]', bs => bs.map(b => b.textContent.trim())),
    ['Turmas · M', 'Turmas · T', 'Quadro por dia', 'Professores']);
  const naGrade = await fr.$$eval('#paineis td.hg-aula', ts => ts.length);
  conferir('a manhã mostra as 50 aulas das duas turmas', naGrade, 50);
  conferir('sem nada da rede: nem barra de confirmação, nem outras unidades',
    await fr.$$eval('#confBarra, #semOutrasWrap, #blocosExternos', es => es.length), 0);
  conferir('ao fim da geração, a pergunta: gravar esta versão?', await fr.$eval('#verNova', e => !e.hidden), true);
  await fr.click('#verGravarNova');
  await fr.waitForFunction(() => document.querySelectorAll('table.ver-tab tbody tr').length === 1, null, { timeout: 20000 });
  conferir('a versão fica neste navegador, e o painel diz isso',
    /Ficam só neste navegador/.test(await fr.$eval('#verCorpo', e => e.textContent)), true);
  const [dl] = await Promise.all([pg.waitForEvent('download', { timeout: 20000 }), fr.click('#btnXlsx')]);
  const wbOut = new ExcelJS.Workbook();
  await wbOut.xlsx.readFile(await dl.path());
  conferir('o Excel sai com as três abas', wbOut.worksheets.map(w => w.name), ['Turmas', 'Quadro por dia', 'Professores']);
  conferir('com o nome da escola e o ano no alto',
    /Escola Teste · Grade de horário de 2027/.test(String(wbOut.getWorksheet('Turmas').getCell(1, 1).value)), true);
  /* recarregada a página, a última planilha e a grade voltam deste navegador */
  await pg.reload();
  const fr2 = pg;
  await fr2.waitForFunction(() => document.querySelector('#saida .hr-aud'), null, { timeout: 30000 });
  conferir('recarregada, a planilha e a grade voltam deste navegador',
    [/Escola Teste/.test(await fr2.$eval('#planResumo', e => e.textContent)),
     await fr2.$$eval('#paineis td.hg-aula', ts => ts.length)], [true, 50]);

  console.log('\n3. Sem sessão, só a porta');
  const ctx2 = await nav.newContext();
  const p2 = await ctx2.newPage();
  p2.on('pageerror', e => erros.push('sem sessão: ' + String(e.message)));
  await p2.route(/cdn\.jsdelivr\.net/, r => r.fulfill({ contentType: 'text/css', body: '' }));
  await p2.goto(base + '/horarios/');
  await p2.waitForSelector('#acessoForm');
  conferir('outro navegador, sem sessão: pede o login e não monta nada',
    [await p2.$('#acessoForm') !== null, await p2.evaluate(() => typeof window.MapaHorarioEscola)], [true, 'undefined']);

  console.log('\n4. Nenhum erro de JavaScript');
  conferir('sem erro na página nem no Worker', erros, []);
  await nav.close(); srv.close();
}

principal().then(() => {
  console.log(`\n${certas} conferências certas, ${falhas} falhas.`);
  process.exit(falhas ? 1 : 0);
}).catch(e => { console.error(e); process.exit(1); });
