'use strict';
/* =====================================================================
 * horario-planilha.js  —  a planilha da escola vira a lista de aulas
 *
 * CLASSIFICAÇÃO: INTERNO. A planilha é lida NESTE navegador e nada dela vai
 * a servidor nenhum: o que sai daqui é a lista de aulas que o motor da grade
 * (horario-regra.js) recebe, no MESMO formato das linhas do GPR já
 * convertidas no MAPA.
 *
 * O modelo (aba "Aulas"), uma linha por aula da turma:
 *   Turma | Turno | Segmento | Disciplina | Professor | Aulas por semana | Regência
 * e a aba "Escola", com o nome da escola e o ano letivo.
 *
 * ⚠️ NADA É DESCARTADO CALADO: linha que não entra volta em `erros`, com o
 * número dela na planilha e o motivo. Aula que some sem ninguém saber por
 * quê é o defeito mais caro de uma grade de horário — ela fica com um
 * horário vago que ninguém explica.
 * ⚠️ Professor em branco NÃO é erro: é a aula "a atribuir", que ocupa o
 * horário da turma sem professor (como o saldo da rede no MAPA).
 * ===================================================================== */
(function (raiz) {

  const semAcento = s => String(s == null ? '' : s).normalize('NFD')
    .replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();

  /* as colunas e os nomes que a planilha pode usar para cada uma */
  const COLUNAS = {
    turma:      { rotulo: 'Turma', obrig: true, aceita: ['TURMA', 'CLASSE', 'SALA'] },
    turno:      { rotulo: 'Turno', obrig: true, aceita: ['TURNO', 'PERIODO'] },
    segmento:   { rotulo: 'Segmento', obrig: false, aceita: ['SEGMENTO', 'ETAPA', 'NIVEL', 'ETAPA DE ENSINO'] },
    disciplina: { rotulo: 'Disciplina', obrig: true, aceita: ['DISCIPLINA', 'COMPONENTE', 'MATERIA', 'COMPONENTE CURRICULAR'] },
    professor:  { rotulo: 'Professor', obrig: false, aceita: ['PROFESSOR', 'PROFESSORA', 'PROFESSOR(A)', 'DOCENTE'] },
    aulas:      { rotulo: 'Aulas por semana', obrig: true,
                  aceita: ['AULAS POR SEMANA', 'AULAS SEMANAIS', 'AULAS', 'CARGA', 'CARGA HORARIA', 'QUANTIDADE DE AULAS'] },
    regencia:   { rotulo: 'Regência', obrig: false, aceita: ['REGENCIA', 'REGENTE', 'POLIVALENTE'] }
  };

  /* ⚠️ O turno vira a FAIXA do dia do motor (M, T, N). Turmas de turnos
   * diferentes são grades paralelas que dividem os professores — é o que
   * deixa o mesmo professor dar aula de manhã numa turma e à tarde noutra. */
  const TURNOS = [
    { faixa: 'M', nome: 'Manhã', aceita: ['MANHA', 'M', 'MATUTINO', 'MANHÃ'] },
    { faixa: 'T', nome: 'Tarde', aceita: ['TARDE', 'T', 'VESPERTINO'] },
    { faixa: 'N', nome: 'Noite', aceita: ['NOITE', 'N', 'NOTURNO'] }
  ];
  const SEGMENTOS = [
    { nome: 'Educação Infantil', seg: 'F1', infantil: true,
      aceita: ['EDUCACAO INFANTIL', 'INFANTIL', 'EI'] },
    { nome: 'Fundamental I', seg: 'F1', infantil: false,
      aceita: ['FUNDAMENTAL I', 'FUNDAMENTAL 1', 'ANOS INICIAIS', 'FUND I', 'EF I', 'EF1', 'F1'] },
    { nome: 'Fundamental II', seg: 'F2', infantil: false,
      aceita: ['FUNDAMENTAL II', 'FUNDAMENTAL 2', 'ANOS FINAIS', 'FUND II', 'EF II', 'EF2', 'F2'] },
    { nome: 'Ensino Médio', seg: 'F2', infantil: false,
      aceita: ['ENSINO MEDIO', 'MEDIO', 'EM'] }
  ];
  const SIM = ['SIM', 'S', 'X', 'VERDADEIRO', 'TRUE', '1'];

  function acharTurno(v) {
    const t = semAcento(v);
    return TURNOS.find(x => x.aceita.includes(t)) || null;
  }
  function acharSegmento(v) {
    const t = semAcento(v);
    return SEGMENTOS.find(x => x.aceita.includes(t)) || null;
  }
  /* sem a coluna Segmento, o nome da turma costuma dizer */
  function segmentoPeloNome(turma) {
    const t = semAcento(turma);
    if (/BERCARIO|MATERNAL|JARDIM|PRE\b|PRE-|INFANTIL|NIVEL/.test(t)) return SEGMENTOS[0];
    const ano = t.match(/\b([1-9])\s*[ºO°]?\s*ANO\b/);
    if (ano) return Number(ano[1]) <= 5 ? SEGMENTOS[1] : SEGMENTOS[2];
    if (/SERIE|MEDIO|\bEM\b/.test(t)) return SEGMENTOS[3];
    return null;
  }
  /* a regência também é reconhecida pelo nome, como no MAPA */
  const discDeRegencia = d => /REGENCIA|POLIVALENTE|MAGISTERIO/.test(semAcento(d));

  /* o professor é identificado pelo NOME (não há código): duas grafias do
   * mesmo nome com acento ou caixa diferentes são a mesma pessoa */
  const chaveProf = n => 'P:' + semAcento(n);

  /* o valor de uma célula, seja do ExcelJS (texto rico, fórmula, data) ou de
   * um CSV (texto) */
  function texto(v) {
    if (v == null) return '';
    if (typeof v === 'object') {
      if (Array.isArray(v.richText)) return v.richText.map(r => r.text).join('');
      if ('result' in v) return texto(v.result);
      if ('text' in v) return texto(v.text);
      if (v instanceof Date) return v.toISOString().slice(0, 10);
      return '';
    }
    return String(v).trim();
  }

  /* ⚠️ O cabeçalho é ACHADO pelo nome, na primeira linha que tem Turma e
   * Disciplina — não por posição: a escola reordena colunas e acrescenta as
   * dela, e casar por posição trocaria a disciplina pelo professor sem nada
   * acusar. */
  function acharCabecalho(linhas) {
    for (let i = 0; i < Math.min(linhas.length, 15); i++) {
      const cab = linhas[i].map(semAcento);
      const col = {};
      for (const [k, def] of Object.entries(COLUNAS)) {
        const j = cab.findIndex(c => def.aceita.includes(c));
        if (j >= 0) col[k] = j;
      }
      if (col.turma != null && col.disciplina != null) return { linha: i, col };
    }
    return null;
  }

  /* A regra, pura: linhas (listas de células) → aulas. `meta` traz o nome da
   * escola e o ano. Usada pelo navegador e pelo ensaio. */
  function lerLinhas(linhas, meta) {
    const m = meta || {};
    const erros = [], avisos = [];
    const cab = acharCabecalho(linhas);
    if (!cab) {
      return { escola: m.escola || '', ano: m.ano || null, regs: [], avisos,
        erros: [{ linha: 0, motivo: 'não achei o cabeçalho: a aba "Aulas" precisa das colunas '
          + Object.values(COLUNAS).filter(c => c.obrig).map(c => c.rotulo).join(', ') }] };
    }
    const faltam = Object.entries(COLUNAS).filter(([k, d]) => d.obrig && cab.col[k] == null).map(([, d]) => d.rotulo);
    if (faltam.length) {
      return { escola: m.escola || '', ano: m.ano || null, regs: [], avisos,
        erros: [{ linha: cab.linha + 1, motivo: 'falta a coluna ' + faltam.join(', ') }] };
    }
    const c = cab.col, brutas = [];
    for (let i = cab.linha + 1; i < linhas.length; i++) {
      const L = linhas[i];
      const v = k => (c[k] == null ? '' : texto(L[c[k]]));
      const turma = v('turma'), disciplina = v('disciplina');
      const nLinha = i + 1;
      if (!turma && !disciplina && !v('aulas') && !v('professor')) continue;   // linha em branco
      if (!turma) { erros.push({ linha: nLinha, motivo: 'sem turma' }); continue; }
      if (!disciplina) { erros.push({ linha: nLinha, motivo: `turma ${turma} sem disciplina` }); continue; }
      const turno = acharTurno(v('turno'));
      if (!turno) { erros.push({ linha: nLinha, motivo: `turno "${v('turno')}" não reconhecido (use Manhã, Tarde ou Noite)` }); continue; }
      const aulasTxt = v('aulas').replace(',', '.');
      const aulas = Number(aulasTxt);
      if (!Number.isInteger(aulas) || aulas < 1 || aulas > 40) {
        erros.push({ linha: nLinha, motivo: `"${v('aulas')}" não é um número de aulas por semana (1 a 40)` });
        continue;
      }
      let seg = v('segmento') ? acharSegmento(v('segmento')) : null;
      if (v('segmento') && !seg) {
        erros.push({ linha: nLinha, motivo: `segmento "${v('segmento')}" não reconhecido` });
        continue;
      }
      if (!seg) seg = segmentoPeloNome(turma) || SEGMENTOS[2];
      const prof = v('professor');
      const regTxt = semAcento(v('regencia'));
      brutas.push({ nLinha, turma, turno, seg, disciplina, aulas, prof,
                    regencia: SIM.includes(regTxt) || discDeRegencia(disciplina) });
    }
    /* ⚠️ A MESMA turma em DOIS turnos (a integral) vira duas turmas do motor,
     * uma por turno — a manhã e a tarde são duas grades. Turma de um turno só
     * fica com o nome que a escola deu. */
    const turnosDa = new Map();
    for (const b of brutas) {
      if (!turnosDa.has(b.turma)) turnosDa.set(b.turma, new Set());
      turnosDa.get(b.turma).add(b.turno.faixa);
    }
    /* linhas repetidas (mesma turma, turno, disciplina e professor) SOMAM, e a
     * tela diz que somou: duas linhas de 2 aulas são 4 aulas daquilo */
    const porChave = new Map();
    const nomes = new Map();
    for (const b of brutas) {
      const id = turnosDa.get(b.turma).size > 1 ? `${b.turma} · ${b.turno.nome}` : b.turma;
      const pk = b.prof ? chaveProf(b.prof) : null;
      if (pk && !nomes.has(pk)) nomes.set(pk, b.prof);
      const k = [id, b.turno.faixa, semAcento(b.disciplina), pk || ''].join('|');
      const r = porChave.get(k);
      if (r) { r.carga += b.aulas; r.repetida = true; if (b.regencia) r.regencia = true; continue; }
      porChave.set(k, {
        turno: b.turno.faixa, turma: id, segmento: b.seg.seg, disciplina: b.disciplina,
        carga: b.aulas, prof: pk, nome: pk ? nomes.get(pk) : null,
        etapa: false, infantil: b.seg.infantil, integral: false, regencia: b.regencia
      });
    }
    const regs = [...porChave.values()];
    const repetidas = regs.filter(r => r.repetida).length;
    if (repetidas) avisos.push(`${repetidas} aula(s) apareciam em mais de uma linha (mesma turma, turno, `
      + 'disciplina e professor) e tiveram as aulas somadas.');
    for (const r of regs) delete r.repetida;
    /* a turma que passa do que cabe numa semana de 5 dias, com 8 aulas por dia */
    const porTurma = {};
    for (const r of regs) porTurma[r.turma] = (porTurma[r.turma] || 0) + r.carga;
    for (const [t, n] of Object.entries(porTurma))
      if (n > 40) avisos.push(`a turma ${t} tem ${n} aulas por semana — mais de 8 por dia.`);
    return { escola: m.escola || '', ano: m.ano || null, regs, erros, avisos };
  }

  /* a aba "Escola": pares rótulo | valor */
  function lerMeta(linhas) {
    const meta = {};
    for (const L of linhas) {
      const k = semAcento(texto(L[0])), val = texto(L[1]);
      if (!val) continue;
      if (/^(NOME DA )?ESCOLA$|^NOME$/.test(k)) meta.escola = val;
      if (/^ANO( LETIVO)?$/.test(k)) meta.ano = Number(val) || null;
    }
    return meta;
  }

  /* CSV simples, com aspas e separador ; ou , (o Excel em português salva
   * com ponto e vírgula) */
  function lerCsv(txt) {
    const prim = txt.split(/\r?\n/, 1)[0] || '';
    const sep = (prim.match(/;/g) || []).length >= (prim.match(/,/g) || []).length ? ';' : ',';
    const linhas = [];
    let L = [], campo = '', aspas = false;
    for (let i = 0; i < txt.length; i++) {
      const ch = txt[i];
      if (aspas) {
        if (ch === '"' && txt[i + 1] === '"') { campo += '"'; i++; }
        else if (ch === '"') aspas = false;
        else campo += ch;
      } else if (ch === '"') aspas = true;
      else if (ch === sep) { L.push(campo); campo = ''; }
      else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && txt[i + 1] === '\n') i++;
        L.push(campo); linhas.push(L); L = []; campo = '';
      } else campo += ch;
    }
    if (campo || L.length) { L.push(campo); linhas.push(L); }
    return linhas;
  }

  const LIMITE_BYTES = 5 * 1024 * 1024;

  /* o arquivo inteiro: .xlsx (ExcelJS) ou .csv */
  async function lerArquivo(arq) {
    if (!arq) throw new Error('nenhum arquivo');
    if (arq.size > LIMITE_BYTES) throw new Error('o arquivo passa de 5 MB — uma grade de escola cabe em bem menos');
    const nome = String(arq.name || '');
    const escolaDoNome = nome.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
    if (/\.csv$/i.test(nome)) {
      const r = lerLinhas(lerCsv(await arq.text()), { escola: escolaDoNome });
      return r;
    }
    if (/\.xls$/i.test(nome)) {
      throw new Error('o formato .xls antigo não é lido aqui: abra no Excel e salve como .xlsx');
    }
    if (typeof raiz.ExcelJS === 'undefined') throw new Error('o leitor de planilhas ainda não carregou; tente de novo em alguns segundos');
    const wb = new raiz.ExcelJS.Workbook();
    await wb.xlsx.load(await arq.arrayBuffer());
    const linhasDa = ws => {
      const out = [];
      ws.eachRow({ includeEmpty: true }, (row, n) => {
        const L = [];
        row.eachCell({ includeEmpty: true }, (cell, k) => { L[k - 1] = cell.value; });
        out[n - 1] = L;
      });
      for (let i = 0; i < out.length; i++) if (!out[i]) out[i] = [];
      return out;
    };
    const achar = rx => wb.worksheets.find(w => rx.test(semAcento(w.name)));
    const abaAulas = achar(/^AULAS?$/) || wb.worksheets.find(w => acharCabecalho(linhasDa(w))) || wb.worksheets[0];
    const abaEscola = achar(/^ESCOLA$/);
    const meta = abaEscola ? lerMeta(linhasDa(abaEscola)) : {};
    if (!meta.escola) meta.escola = escolaDoNome;
    return lerLinhas(linhasDa(abaAulas), meta);
  }

  /* o modelo para baixar: aba Aulas (com exemplo e listas de escolha), aba
   * Escola e aba Como preencher */
  async function baixarModelo() {
    if (typeof raiz.ExcelJS === 'undefined') throw new Error('o gerador de planilhas ainda não carregou');
    const wb = new raiz.ExcelJS.Workbook();
    const ws = wb.addWorksheet('Aulas', { views: [{ state: 'frozen', ySplit: 1 }] });
    ws.columns = [
      { header: 'Turma', width: 14 }, { header: 'Turno', width: 10 },
      { header: 'Segmento', width: 20 }, { header: 'Disciplina', width: 22 },
      { header: 'Professor', width: 26 }, { header: 'Aulas por semana', width: 17 },
      { header: 'Regência', width: 11 }
    ];
    const ex = [
      ['1º ano A', 'Manhã', 'Fundamental I', 'Regência', 'Ana Souza', 20, 'Sim'],
      ['1º ano A', 'Manhã', 'Fundamental I', 'Inglês', 'Bruno Lima', 2, ''],
      ['1º ano A', 'Manhã', 'Fundamental I', 'Educação Física', 'Carla Dias', 2, ''],
      ['1º ano A', 'Manhã', 'Fundamental I', 'Arte', 'Diego Reis', 1, ''],
      ['6º ano A', 'Tarde', 'Fundamental II', 'Português', 'Elisa Prado', 5, ''],
      ['6º ano A', 'Tarde', 'Fundamental II', 'Matemática', 'Fábio Nunes', 5, ''],
      ['6º ano A', 'Tarde', 'Fundamental II', 'Inglês', 'Bruno Lima', 2, ''],
      ['6º ano A', 'Tarde', 'Fundamental II', 'Ciências', '', 3, '']
    ];
    ex.forEach(l => ws.addRow(l));
    ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0E7490' } };
    const lista = (col, valores) => {
      for (let r = 2; r <= 500; r++) ws.getCell(`${col}${r}`).dataValidation = {
        type: 'list', allowBlank: true, formulae: ['"' + valores.join(',') + '"'] };
    };
    lista('B', TURNOS.map(t => t.nome));
    lista('C', SEGMENTOS.map(s => s.nome));
    lista('G', ['Sim', 'Não']);
    const we = wb.addWorksheet('Escola');
    we.columns = [{ width: 18 }, { width: 40 }];
    we.addRow(['Nome da escola', 'Escola Exemplo']);
    we.addRow(['Ano letivo', new Date().getFullYear() + 1]);
    we.getColumn(1).font = { bold: true };
    const wc = wb.addWorksheet('Como preencher');
    wc.getColumn(1).width = 110;
    [
      'Uma linha por aula da turma: a turma, o turno, a disciplina, o professor e quantas aulas por semana.',
      'Turno: Manhã, Tarde ou Noite. A mesma turma nos dois turnos (integral) vira duas grades, uma por turno.',
      'Segmento: Educação Infantil, Fundamental I, Fundamental II ou Ensino Médio. Em branco, vale o que o nome da turma disser.',
      'Professor em branco: a aula entra como "a atribuir" — ocupa o horário da turma, sem professor.',
      'Regência = Sim marca o professor polivalente da turma: ele pode dar várias aulas seguidas e mais de duas no dia.',
      'O professor é reconhecido pelo nome: escreva sempre do mesmo jeito.',
      'Na aba Escola, informe o nome da escola e o ano letivo.'
    ].forEach(t => wc.addRow([t]));
    const buf = await wb.xlsx.writeBuffer();
    const blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'modelo-grade-de-horario.xlsx';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }

  raiz.MapaHorarioPlanilha = { COLUNAS, TURNOS, SEGMENTOS, lerLinhas, lerCsv, lerArquivo, baixarModelo };
})(typeof window !== 'undefined' ? window : globalThis);
