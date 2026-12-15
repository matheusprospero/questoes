'use strict';
/* =====================================================================
 * horario-escola.js  —  a Grade de Horário das ESCOLAS PARTICULARES
 *
 * CLASSIFICAÇÃO: INTERNO — a tela só abre dentro da plataforma, para a conta
 * de papel "escola" (ou o administrador). NADA do que ela lê ou monta vai a
 * servidor nenhum: a planilha é lida neste navegador, a grade é montada num
 * Web Worker neste navegador, e as versões e a disponibilidade ficam no
 * armazenamento DESTE navegador.
 *
 * ⚠️ É uma ADAPTAÇÃO da tela da Grade de Horário do MAPA (SME Ribeirão
 * Preto), sem a base do GPR e sem nada do banco da rede: a fonte é a
 * planilha que a escola sobe (`horario-planilha.js`). O MOTOR — os arquivos
 * horario-regra, -viabilidade, -solver, -auditoria e -worker — é cópia SEM
 * EDIÇÃO dos do MAPA. 🚫 Não mexa neles aqui: correção do motor é feita lá e
 * copiada para cá, senão as duas grades passam a discordar em silêncio.
 * ===================================================================== */

(function () {

  const $ = s => document.querySelector(s);
  const esc = x => String(x == null ? '' : x)
    .replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  /* ⚠️ Cada professor tem a SUA cor (pedido da SME em 2026-11-29): numa grade
   * de 30 células o rótulo é pequeno demais para seguir com o olho. Os
   * matizes vão pelo ÂNGULO ÁUREO, não por divisão igual do círculo — com 31
   * professores a divisão igual põe vizinhos a 11°, indistinguíveis. */
  const corProf = i => Math.round((i * 137.508) % 360);

  /* ── a PLANILHA da escola: { escola, ano, regs } (ver horario-planilha.js).
   * Ela fica guardada neste navegador, para a tela abrir com a última
   * planilha subida. */
  const PLAN_CHAVE = 'questoes_horario_planilha_v1';
  let PLANILHA = null;
  function planilhaGuardada() {
    try { const p = JSON.parse(localStorage.getItem(PLAN_CHAVE) || 'null');
          return p && Array.isArray(p.regs) ? p : null; } catch (e) { return null; }
  }

  /* ═══════════════ o horário CONFIRMADO, no banco (desde 2026-12-04) ═══════════════
   *
   * Pedido da SME: quando uma escola confirma o horário, as aulas dela passam
   * a ocupar a agenda de cada professor, e a outra escola que tem o mesmo
   * professor abre a tela vendo esses horários bloqueados, com o nome da
   * escola. Premissas aceitas por ela no mesmo dia:
   *   1. só "Confirmar horário" publica — gerar, trocar e reacomodar não;
   *   2. quem confirma primeiro ocupa; confirmar POR CIMA é permitido, e o
   *      choque aparece marcado nas duas escolas, sem apagar grade nenhuma;
   *   3. não há folga de deslocamento: sair na 3ª aula de uma e entrar na 4ª
   *      da outra é permitido;
   *   4. a outra escola vê "aula na unidade X", sem turma nem disciplina;
   *   5. a identidade é o CÓDIGO do professor — dois códigos, duas pessoas.
   *
   * ⚠️ QUEM PODE CONFIRMAR, QUEM VÊ e O QUE É GRAVADO é decidido pelo banco
   * (`horario_pode_confirmar`, `horario_confirmar`, `horario_confirmada`,
   * `horario_ocupacao_outras`, `horario_retirar_confirmacao`, todas
   * `SECURITY DEFINER` — script `db/horario-compartilhado.sql`, fora do
   * repositório). A tela PERGUNTA pela mesma função que a gravação usa: não
   * oferece o botão que o banco vai recusar.
   * ⚠️ Sem as funções no banco (script não rodado), tudo volta a ser como
   * antes — a grade fica só no navegador — e a tela DIZ isso. */
  let BANCO = 'local';      // 'carregando' | 'ok' | 'sem-sql' | 'sem-ano' | 'erro'
  let BANCO_ERRO = '';
  let PODE_CONF = false;
  let CONF = null;               // { confirmada_em, confirmada_por, slots, grade }
  let OCUP_EXT = [];             // [{ codigo_professor, dia, faixa, aula, unidade, confirmada_em }]
  /* ⚠️ A SUGESTÃO da rodada da Secretaria (desde 2026-12-05,
   * `db/horario-sugestoes.sql`): a desta unidade (`SUG`), que a tela abre
   * quando a escola ainda não confirmou nem mexeu, e a das OUTRAS unidades
   * (`OCUP_SUG`), que vale como "prefere não" quando a escola gera de novo.
   * Sem o script no banco, as duas ficam vazias e nada muda. */
  let SUG = null;                // { slots, grade, rodada, gerada_em, gerada_por, resultado }
  let OCUP_SUG = [];             // [{ codigo_professor, dia, faixa, aula, unidade, gerada_em }]
  let SUG_SQL = true;            // as funções da sugestão existem no banco?
  let CARGA_BANCO = null;        // a promessa da carga da unidade aberta

  async function rpc() {
    /* sem banco nesta plataforma: toda função "não existe", e a tela segue
     * pelo caminho do navegador (o mesmo do MAPA sem os scripts SQL) */
    const e = new Error('sem banco');
    e.status = 404; e.codigo = 'PGRST202';
    throw e;
  }
  /* função ausente no banco: o PostgREST responde 404 com PGRST202 */
  const semSql = e => e && (e.codigo === 'PGRST202' || e.status === 404);

  /* ── O ANO LETIVO da grade (pedido da SME em 2026-12-08) ──────────────
   * A planilha guarda dois anos, e a grade de 2027 é OUTRA grade:
   * outros professores, outras turmas. Por isso o ano vai em TODA chamada ao
   * banco (`p_ano`) e em toda chave do navegador. Sem isso, confirmar o
   * horário de 2027 apagaria o de 2026 da mesma escola, e o horário que uma
   * escola confirmou em 2026 bloquearia o professor na grade de 2027 de
   * outra — sem erro nenhum, porque as duas gravações são válidas.
   *
   * ⚠️ OS ANOS LIBERADOS PARA A GRADE (decisão da SME em 2026-12-14: "vamos
   * deixar apenas 2027 disponível para uso"). A grade NÃO segue mais a
   * escolha de ano das telas de Atribuição quando ela cai fora desta lista:
   * com um ano só, ele é cravado, a tela mostra o selo e não o seletor, e a
   * escolha das outras telas fica como estava (quem consulta 2026 na
   * Atribuição continua em 2026 lá). Com mais de um ano liberado, volta o
   * seletor compartilhado, só com os anos da lista.
   * Ano novo para a grade é uma linha aqui. `MAPA_HORARIO_ANOS` existe para
   * o ensaio exercitar dois anos; fora dele, ninguém o define. */
  const MA = () => window.MapaAtribuicao;
  function anoDaTela() {
    const a = PLANILHA && Number(PLANILHA.ano);
    return Number.isInteger(a) && a > 2000 ? a : new Date().getFullYear();
  }
  function anoVigente() { return anoDaTela(); }
  /* o banco já sabe o ano? null = ainda não se sabe; false = falta rodar o
   * horario-ano.sql (as funções antigas, sem p_ano, são do ano VIGENTE) */
  let ANO_SQL = null;
  async function rpcAno() { return rpc(); }
  const semAnoSql = e => e && e.codigo === 'SEM_ANO';

  /* As chaves do navegador levam o ano. ⚠️ Antes de 2026-12-08 elas não
   * levavam, e o que ficou guardado era do ano vigente DE ENTÃO, 2026
   * (`ANO_LEGADO`) — por isso só nele a leitura cai na chave antiga. Cravado,
   * e não `anoVigente()`: em 1º de janeiro o vigente vira 2027, e a grade de
   * 2026 guardada sem ano reapareceria como se fosse de 2027. Gravar apaga a antiga, senão ela voltaria
   * no dia em que a nova fosse removida. */
  function chaveLocal(base, uni, ano) {
    const a = ano || anoDaTela();
    return 'questoes_' + (uni == null ? `${base}:${a}` : `${base}:${a}:${uni}`);
  }
  const chaveLegada = (base, uni) => (uni == null ? base : `${base}:${uni}`);
  const ANO_LEGADO = -1;   // sem chaves antigas nesta plataforma
  const LS = {
    get(base, uni) {
      try {
        const v = localStorage.getItem(chaveLocal(base, uni));
        if (v != null || anoDaTela() !== ANO_LEGADO) return v;
        return localStorage.getItem(chaveLegada(base, uni));
      } catch (e) { return null; }
    },
    set(base, uni, v) {
      try {
        localStorage.setItem(chaveLocal(base, uni), v);
        if (anoDaTela() === ANO_LEGADO) localStorage.removeItem(chaveLegada(base, uni));
      } catch (e) {}
    },
    del(base, uni) {
      try {
        localStorage.removeItem(chaveLocal(base, uni));
        if (anoDaTela() === ANO_LEGADO) localStorage.removeItem(chaveLegada(base, uni));
      } catch (e) {}
    }
  };

  /* o nome da OUTRA escola, como o resto do MAPA o escreve */
  const uniOficial = u => (window.MapaUnidades ? window.MapaUnidades.oficial(u) : u) || u;
  /* curto, para caber na célula da grade: "José Delibo" em vez de
   * "JOSE DELIBO, EMEF". O completo vai no balão. */
  function uniCurta(u) {
    const base = String(uniOficial(u)).split(',')[0];
    const n = nomeLegivel(base);
    return n.length <= 20 ? n : nomeCurto(base);
  }

  async function carregarDoBanco() {
    BANCO = 'local'; BANCO_ERRO = ''; PODE_CONF = false; CONF = null; OCUP_EXT = [];
    SUG = null; OCUP_SUG = []; SUG_SQL = false;
    EXT_CACHE = null; SUG_CACHE = null; DESL_CACHE = null;
  }

  /* ⚠️ A ocupação externa vai ao Worker como (dia, faixa, aula) e o professor
   * com o mesmo id da escola montada ('P' + código). Quem converte para o
   * slot é o `horario-regra.js`, do outro lado, com a matriz de lá. */
  /* ⚠️ O RECREIO DA OUTRA ESCOLA (decisão da SME em 2026-12-14: o recreio
   * de qualquer uma das duas serve de trânsito). Vem do banco com a
   * ocupação (`recreio_apos`, db/horario-recreio.sql); sem o script, ou de
   * grade gravada antes dele, não vem — e aí vale só o recreio daqui. */
  const recreioDe = o => {
    const r = Number(o && o.recreio_apos);
    return Number.isInteger(r) && r >= 1 ? r : undefined;
  };

  function ocupParaWorker() {
    if (!OCUP_EXT.length) return null;
    return OCUP_EXT.map(o => ({ prof: 'P' + o.codigo_professor, dia: o.dia, faixa: o.faixa,
                                aula: o.aula, unidade: uniOficial(o.unidade),
                                recreio: recreioDe(o) }));
  }

  /* a sugestão das outras unidades, no formato do Worker: só "prefere não" */
  function ocupSugParaWorker() {
    if (!OCUP_SUG.length) return null;
    return OCUP_SUG.map(o => ({ prof: 'P' + o.codigo_professor, dia: o.dia, faixa: o.faixa,
                                aula: o.aula, unidade: uniOficial(o.unidade),
                                recreio: recreioDe(o) }));
  }
  /* { profId: Map(slot → unidade) } das SUGESTÕES das outras unidades */
  let SUG_CACHE = null;
  function sugMapa(m) {
    if (!m) return {};
    if (SUG_CACHE && SUG_CACHE.m === m) return SUG_CACHE.mapa;
    const mapa = {};
    for (const o of OCUP_SUG) {
      const s = window.MapaHorario.horarioParaSlot(m, o);
      if (s < 0) continue;
      const id = 'P' + o.codigo_professor;
      if (!mapa[id]) mapa[id] = new Map();
      if (!mapa[id].has(s)) mapa[id].set(s, o.unidade);
    }
    SUG_CACHE = { m, mapa };
    return mapa;
  }

  /* { profId: Map(slot → unidade) } na matriz que a TELA tem (dado puro).
   * Guardado até a matriz ou a ocupação mudarem. */
  let EXT_CACHE = null;
  function extMapa(m) {
    if (!m) return {};
    if (EXT_CACHE && EXT_CACHE.m === m) return EXT_CACHE.mapa;
    const mapa = {};
    for (const o of OCUP_EXT) {
      const s = window.MapaHorario.horarioParaSlot(m, o);
      if (s < 0) continue;
      const id = 'P' + o.codigo_professor;
      if (!mapa[id]) mapa[id] = new Map();
      if (!mapa[id].has(s)) mapa[id].set(s, o.unidade);
    }
    EXT_CACHE = { m, mapa };
    return mapa;
  }

  /* o horário de cada professor DESTA grade, no formato que o banco guarda:
   * código, dia, faixa e aula — nunca o slot, que só vale nesta escola */
  function ocupacaoDaGrade(R) {
    const out = [], visto = new Set(), m = R.matriz;
    for (let t = 0; t < R.turmas.length; t++) for (let s = 0; s < m.slots; s++) {
      const a = R.grade[t * m.slots + s];
      if (a < 0) continue;
      const pi = R.aulaProf[a];
      if (pi < 0) continue;
      const c = String(R.professores[pi].id).replace(/\D/g, '');
      if (!c) continue;
      const h = window.MapaHorario.slotParaHorario(m, s);
      const k = c + '|' + h.dia + '|' + h.faixa + '|' + h.aula;
      if (visto.has(k)) continue;
      visto.add(k);
      out.push({ c, d: h.dia, f: h.faixa, a: h.aula });
    }
    return out;
  }

  /* ⚠️ A GRADE GUARDADA FORA DESTA SESSÃO vai pelo SENTIDO de cada célula —
   * turma, horário, disciplina e professor —, nunca pelo índice da aula: o
   * índice é a ordem em que as linhas da base chegaram, e a base é relida a
   * cada 10 minutos. Quem casa de volta é o Worker (`gradeDeSemantica`). */
  function semDaGrade(R) {
    const celulas = [], m = R.matriz;
    for (let t = 0; t < R.turmas.length; t++) for (let s = 0; s < m.slots; s++) {
      const a = R.grade[t * m.slots + s];
      if (a < 0) continue;
      const pi = R.aulaProf[a];
      celulas.push([R.turmas[t].id, s, R.aulas[a].disciplina, pi >= 0 ? R.professores[pi].id : null]);
    }
    /* `r`: depois de qual aula fica o recreio desta escola. As OUTRAS
     * escolas o leem com a ocupação (o recreio de qualquer uma das duas é
     * trânsito) — vai DENTRO da grade, que o banco guarda como veio. */
    return { v: 1, r: m.recreioApos, celulas };
  }
  const chaveSem = sem => JSON.stringify(((sem && sem.celulas) || []).slice()
    .sort((x, y) => String(x[0]).localeCompare(String(y[0])) || x[1] - y[1]));

  const dataHora = iso => {
    const d = new Date(iso);
    return isNaN(d) ? '' : d.toLocaleDateString('pt-BR') + ' às '
      + d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  };

  /* "Salvador Marturano, EMEF" → "Salvador Marturano": o nome inteiro, sem
   * cortar, para as frases (a célula usa `uniCurta`) */
  const uniLegivel = u => nomeLegivel(String(uniOficial(u)).split(',')[0]);
  const DA_FAIXA = { M: 'da manhã', J: 'do intermediário', T: 'da tarde', N: 'da noite', I: 'do integral' };
  function horarioPorExtenso(m, h) {
    const d = m.dias[h.dia];
    const dn = (DIA_NOME[d] || d || '').toLowerCase();
    return `${dn}${d !== 'SAB' && d !== 'DOM' ? '-feira' : ''}, ${h.aula}ª aula ${DA_FAIXA[h.faixa] || ''}`.trim();
  }
  /* quando a OUTRA unidade confirmou o horário dela */
  function confirmadaEmOutra(codigo, unidadeOficial) {
    let quando = '';
    for (const o of OCUP_EXT)
      if (o.codigo_professor === codigo && uniOficial(o.unidade) === unidadeOficial
          && o.confirmada_em > quando) quando = o.confirmada_em;
    return quando;
  }

  /* ⚠️ OS CHOQUES COM OUTRA UNIDADE, POR EXTENSO (relato da SME em
   * 2026-12-04): a escola que confirmou primeiro via só "o horário de 1
   * professor mudou em outra unidade", e a que confirmou por cima via a
   * célula acesa — nenhuma das duas dizia QUEM, ONDE e QUANDO. Isto é lido
   * da conferência (`auditoria.onde`, que traz o professor e a unidade), 🚫
   * nunca recontado aqui: duas réguas divergem na primeira correção.
   * Agrupado por professor × unidade, um item por horário. */
  /* "fora da disponibilidade" é só o que a ESCOLA marcou: a aula em outra
   * unidade, o trânsito e a volta à mesma unidade também são horários
   * proibidos (e estão dentro do número da auditoria), mas cada um tem a
   * sua linha, porque a ação para resolver é outra */
  function dispSoDe(au) {
    return au.foraDaDisponibilidade - (au.emOutraEscola || 0) - (au.emTransito || 0) - (au.voltaOutra || 0);
  }
  function deslocDe(au) {
    return (au.emTransito || 0) + (au.voltaOutra || 0) + (au.vaiEVolta || 0);
  }
  function temFora() { return OCUP_EXT.length > 0 || OCUP_SUG.length > 0; }

  /* { profId: Map(slot → {tipo, unidade, duro}) } — o trânsito e a volta à
   * mesma unidade, pela MESMA conta do solver (`calcularDeslocamento`, em
   * `horario-regra.js`), sobre a matriz que a tela tem. É o que a grade do
   * professor e o painel de disponibilidade desenham. */
  let DESL_CACHE = null;
  function deslMapa(m) {
    if (!m || !window.MapaHorario.calcularDeslocamento) return {};
    if (DESL_CACHE && DESL_CACHE.m === m) return DESL_CACHE.mapa;
    const lista = [].concat((ocupParaWorker() || []).map(o => Object.assign(o, { duro: true })),
                            (ocupSugParaWorker() || []).map(o => Object.assign(o, { duro: false })));
    const mapa = {};
    for (const [id, R] of window.MapaHorario.calcularDeslocamento(m, lista)) mapa[id] = R.marcas;
    DESL_CACHE = { m, mapa };
    return mapa;
  }

  function rotDesl(x) {
    const u = uniOficial(x.unidade);
    return (x.tipo === 'transito'
      ? 'aula de trânsito: o professor dá aula na unidade ' + u + ' no horário vizinho'
      : 'entre duas aulas do professor na unidade ' + u + ': vir para cá seria ir e voltar')
      + (x.duro ? '' : ' (sugestão, ainda não confirmada)');
  }

  function choquesExternos(R, marcas) {
    if (!R || !R.auditoria) return [];
    const m = R.matriz, grupos = new Map(), visto = new Set();
    for (const o of marcas || R.auditoria.onde || []) {
      if (!o.unidade || o.prof == null) continue;
      const k = o.prof + '|' + o.slot + '|' + o.turma;
      if (visto.has(k)) continue;
      visto.add(k);
      const p = R.professores[o.prof] || {};
      const tipo = o.tipo === 'volta' ? 'vaiVolta' : (o.tipo || 'choque');
      const g = o.prof + '|' + o.unidade + '|' + tipo;
      if (!grupos.has(g)) grupos.set(g, { profId: p.id, nome: nomeLegivel(p.nome || p.id),
        unidade: o.unidade, tipo, horarios: [] });
      const a = R.grade[o.turma * m.slots + o.slot];
      grupos.get(g).horarios.push({ slot: o.slot,
        quando: horarioPorExtenso(m, window.MapaHorario.slotParaHorario(m, o.slot)),
        turma: R.turmas[o.turma] ? R.turmas[o.turma].id : '',
        disc: a >= 0 ? R.aulas[a].disciplina : '' });
    }
    const lista = [...grupos.values()];
    for (const g of lista) g.horarios.sort((x, y) => x.slot - y.slot);
    /* o choque (o mesmo horário nas duas) antes do deslocamento */
    const ord = { choque: 0, transito: 1, vaiVolta: 2, sugestao: 0, transitoSug: 1, voltaSug: 2 };
    return lista.sort((x, y) => (ord[x.tipo] - ord[y.tipo]) || x.nome.localeCompare(y.nome, 'pt-BR'));
  }

  function blocoChoques(R) {
    const lista = choquesExternos(R);
    if (!lista.length) return '';
    const conta = f => lista.filter(f).reduce((t, g) => t + g.horarios.length, 0);
    const nC = conta(g => g.tipo === 'choque'), nD = conta(g => g.tipo !== 'choque');
    const plural = k => `${k} aula${k > 1 ? 's' : ''}`;
    const titulo = nC
      ? `Choque com outra unidade — ${plural(nC)}` + (nD ? ` · ${nD} sem trânsito ou com vai e volta` : '')
      : `Deslocamento entre unidades — ${plural(nD)} sem trânsito ou com vai e volta`;
    const itens = lista.map(g => {
      const cod = String(g.profId || '').replace(/\D/g, '');
      const quando = confirmadaEmOutra(cod, g.unidade);
      let ordem = '';
      if (quando && CONF && CONF.confirmada_em)
        ordem = quando > CONF.confirmada_em
          ? `A ${esc(uniLegivel(g.unidade))} confirmou o horário dela em ${esc(dataHora(quando))}, `
            + `<b>depois</b> desta unidade (${esc(dataHora(CONF.confirmada_em))}), por cima deste horário.`
          : `A ${esc(uniLegivel(g.unidade))} já tinha confirmado em ${esc(dataHora(quando))}, `
            + `<b>antes</b> desta unidade.`;
      else if (quando) ordem = `A ${esc(uniLegivel(g.unidade))} confirmou o horário dela em ${esc(dataHora(quando))}.`;
      const uni = `<b>${esc(uniLegivel(g.unidade))}</b>`;
      const frase = g.tipo === 'transito'
        ? `tem aula na ${uni} no horário vizinho, sem aula de trânsito (nem recreio) entre as duas escolas:`
        : g.tipo === 'vaiVolta'
        ? `iria à ${uni} e voltaria no mesmo dia (vai e volta) por causa destas aulas daqui:`
        : `tem aula na ${uni} ` + (g.horarios.length > 1 ? 'nestes horários, em que aqui ele também está:' : 'no mesmo horário em que aqui ele está:');
      return `<li><b>${esc(g.nome)}</b> ${frase}`
        + '<ul>' + g.horarios.map(h => `<li>${esc(h.quando)} — aqui na turma <b>${esc(h.turma)}</b>`
          + (h.disc ? ` (${esc(h.disc)})` : '') + '</li>').join('') + '</ul>'
        + (ordem ? `<span class="hr-choque-ordem">${ordem}</span>` : '') + '</li>';
    }).join('');
    return `<div class="hr-card hr-choque" id="blocoChoques"><h2><i class="bi bi-exclamation-octagon-fill"></i> `
      + `${titulo}</h2>`
      + '<p>O professor não pode estar nas duas escolas ao mesmo tempo, precisa de uma aula de trânsito entre '
      + 'elas (o recreio e o almoço também servem) e não pode ir a outra escola e voltar no mesmo dia: '
      + 'uma das duas grades precisa mudar.</p>'
      + `<ul class="hr-choque-lista">${itens}</ul>`
      + '<p class="hr-choque-como">Para resolver aqui, troque a aula de lugar (clique na aula e depois no '
      + 'destino) ou use <b>Reacomodar o resto</b>, e confirme o horário de novo. Ou combine com a outra '
      + 'unidade para ela mudar o horário dela.</p></div>';
  }

  /* ⚠️ O AVISO contra horário só SUGERIDO para outra unidade, por extenso
   * (relato da SME em 2026-12-13: a rodada da Secretaria marcou a unidade
   * "com problema" e, aberta a unidade, ela não achava o conflito). Na
   * rodada a sugestão das unidades anteriores é restrição DURA; aqui, a
   * sugestão das outras é só "prefere não" — então o mesmo problema aparece
   * como aviso, em âmbar, e este bloco diz onde. */
  function blocoAvisosSugestao(R) {
    const lista = choquesExternos(R, (R && R.auditoria && R.auditoria.avisos) || []);
    if (!lista.length) return '';
    const n = lista.reduce((t, g) => t + g.horarios.length, 0);
    const itens = lista.map(g => {
      const uni = `<b>${esc(uniLegivel(g.unidade))}</b>`;
      const frase = g.tipo === 'transitoSug'
        ? `foi sugerido na ${uni} no horário vizinho, sem aula de trânsito entre as duas escolas:`
        : g.tipo === 'voltaSug'
        ? `iria à ${uni} (sugerida) e voltaria no mesmo dia por causa destas aulas daqui:`
        : `foi sugerido na ${uni} ` + (g.horarios.length > 1 ? 'nestes horários, em que aqui ele também está:'
          : 'no mesmo horário em que aqui ele está:');
      return `<li><b>${esc(g.nome)}</b> ${frase}`
        + '<ul>' + g.horarios.map(h => `<li>${esc(h.quando)} — aqui na turma <b>${esc(h.turma)}</b>`
          + (h.disc ? ` (${esc(h.disc)})` : '') + '</li>').join('') + '</ul></li>';
    }).join('');
    return `<div class="hr-card hr-avisug" id="blocoAvisosSug"><h2><i class="bi bi-exclamation-triangle-fill"></i> `
      + `Horário sugerido para outra unidade — ${n} aula${n > 1 ? 's' : ''}</h2>`
      + '<p>Estas aulas caem em horário que a <b>sugestão da Secretaria</b> deu ao mesmo professor em outra '
      + 'unidade (ou sem aula de trânsito até ela). Na rodada da Secretaria isso conta como problema; aqui '
      + 'é aviso, porque a sugestão da outra unidade ainda não foi confirmada. As aulas estão marcadas '
      + '<b>em amarelo</b> na grade.</p>'
      + `<ul class="hr-choque-lista">${itens}</ul>`
      + '<p class="hr-choque-como">Para resolver aqui, troque a aula de lugar ou use <b>Reacomodar o resto</b>. '
      + 'Se a outra unidade confirmar primeiro, o horário dela vira fato e passa a valer como bloqueio.</p></div>';
  }

  /* quem desta grade tem horário confirmado em outra unidade, POR NOME.
   * ⚠️ A conta é por CÓDIGO (premissa: dois códigos são duas pessoas), e o
   * nome é o que tira a dúvida de "por que 2?" — a mesma pessoa com dois
   * códigos funcionais aparece uma vez, dizendo isso. Código da base que não
   * está NESTA grade (o titular fora da sala) não entra: ele não dá aula aqui. */
  function compartilhados() {
    const meus = new Map(((ESC && ESC.lista) || []).map(x => [x.id, x]));
    const porNome = new Map();
    for (const o of OCUP_EXT) {
      const x = meus.get('P' + o.codigo_professor);
      if (!x) continue;
      const nome = nomeLegivel(x.nome || x.id);
      if (!porNome.has(nome)) porNome.set(nome, { nome, codigos: new Set(), unidades: new Set(), horarios: new Set() });
      const g = porNome.get(nome);
      g.codigos.add(o.codigo_professor);
      g.unidades.add(uniLegivel(o.unidade));
      g.horarios.add(o.codigo_professor + '|' + o.unidade + '|' + o.dia + '|' + o.faixa + '|' + o.aula);
    }
    return [...porNome.values()].sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  }

  /* A barra que diz o estado do horário no banco, e onde mora o botão. */
  function confBarra() {
    /* não há confirmação nem outras unidades nesta plataforma */
    const b = $('#confBarra');
    if (b) b.hidden = true;
  }

  async function confirmarHorario(uni) {
    if (!ATUAL || !PODE_CONF) return;
    const bc = $('#btnConfirmar');
    if (bc) bc.disabled = true;
    prog('<i class="bi bi-hourglass-split"></i> conferindo com o que as outras unidades já confirmaram…');
    /* ⚠️ A ocupação é RELIDA antes de confirmar e a grade é conferida contra
     * ela: outra unidade pode ter confirmado desde que esta tela abriu, e
     * confirmar sem olhar seria publicar um choque sem saber. */
    await carregarDoBanco(uni);
    if (BANCO !== 'ok') { prog(''); return; }
    await edConferirAgora();
    const au = ATUAL.auditoria || {};
    const duro = (au.conflitos || 0) + (au.foraDaDisponibilidade || 0)
      + (au.triplaIndevida || 0) + (au.tresNoDia || 0) + (au.vaiEVolta || 0);
    if (duro) {
      /* ⚠️ Confirmar POR CIMA é permitido (premissa 2): o choque fica marcado
       * nas duas escolas e ninguém perde a grade. Mas a pessoa tem de saber
       * que está fazendo isso. */
      const txt = `A grade tem ${duro} problema(s)`
        + (au.emOutraEscola ? `, ${au.emOutraEscola} deles com aula do professor em outra unidade` : '')
        + (deslocDe(au) ? `, ${deslocDe(au)} de deslocamento entre unidades (trânsito ou vai e volta)` : '')
        + '. Confirmar mesmo assim? As outras unidades verão estes horários ocupados, '
        + 'e os choques aparecerão marcados nas duas.';
      if (!window.confirm(txt)) { prog('confirmação cancelada.'); confBarra(); return; }
    }
    try {
      const r = await rpcAno('horario_confirmar', {
        p_unidade: uni, p_slots: ATUAL.matriz.slots,
        p_grade: semDaGrade(ATUAL), p_ocupacao: ocupacaoDaGrade(ATUAL)
      });
      const x = Array.isArray(r) ? r[0] : r;
      CONF = { confirmada_em: x && x.confirmada_em, confirmada_por: x && x.confirmada_por,
               slots: ATUAL.matriz.slots, grade: semDaGrade(ATUAL) };
      prog(`<span class="bom"><i class="bi bi-check-circle-fill"></i> horário de ${anoDaTela()} confirmado</span>`
        + ` · ${x && x.horarios != null ? x.horarios : ''} horário(s) de professor publicados`);
      /* ⚠️ o que foi confirmado entra no HISTÓRICO, se ainda não estiver lá:
       * confirmar de novo depois substitui a confirmada, e sem isto a de
       * antes se perderia. Falhar aqui não desfaz a confirmação. */
      if (PENDENTE) { PENDENTE = null; verPendenteDesenhar(); }
      if (podeGravarVersao() && VER.onde !== 'carregando' && !VER.lista.some(v => v.chave === chaveAtual())) {
        const d = new Date();
        let nome = `Confirmado em ${d.toLocaleDateString('pt-BR')} às `
          + d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
        if (VER.lista.some(v => String(v.nome).toLowerCase() === nome.toLowerCase())) nome += ' (' + d.getSeconds() + 's)';
        verSalvar(nome).then(v => prog(`<span class="bom"><i class="bi bi-check-circle-fill"></i> horário de ${anoDaTela()} `
          + `confirmado</span> · guardado no histórico como «${esc(v.nome)}»`))
          .catch(e => console.warn('[horário] a confirmação não entrou no histórico:', e));
      }
    } catch (e) {
      /* a mensagem do banco, nunca "Salvo!" quando ele recusou */
      dizer('<b>O horário não foi confirmado.</b> ' + esc(e.message), 'hr-erro');
      prog('');
    }
    confBarra();
  }

  async function retirarConfirmacao(uni) {
    if (!window.confirm(`Retirar a confirmação do horário de ${anoDaTela()}? Os horários desta `
      + 'unidade deixam de aparecer ocupados para as outras. A grade continua na tela.')) return;
    try {
      await rpcAno('horario_retirar_confirmacao', { p_unidade: uni });
      CONF = null;
      prog('confirmação retirada.');
    } catch (e) {
      dizer('<b>Não foi possível retirar a confirmação.</b> ' + esc(e.message), 'hr-erro');
    }
    confBarra();
  }

  /* o seletor é o que a pessoa olha enquanto espera: ele diz o passo, e o
   * erro aparece NELE além do painel — "carregando…" para sempre não é
   * resposta */
  function passo(txt) {
    const s = $('#selUni');
    if (s && s.disabled) s.innerHTML = `<option>${esc(txt)}</option>`;
  }

  /* ─────────────────────── os perfis de aperto ───────────────────────
   * Pedido da SME em 2026-11-30: "cria parâmetros assim, livre, moderado e o
   * ajustado".
   * ⚠️ O perfil NÃO é um modo à parte: ele PREENCHE os três ajustes finos, que
   * continuam visíveis e editáveis. Quem monta a grade precisa ver o que o
   * perfil escolheu — um modo opaco faria a mesma escola sair diferente sem
   * ninguém saber por quê, e a primeira pergunta seria "por que mudou?".
   * ⚠️ Os números ao lado de cada perfil são MEDIDOS, na José Delibo (20
   * turmas, 600 aulas, 31 professores), com 30 s de busca. 🚫 Não escreva
   * promessa aqui sem medir: a tela estaria prometendo o que o solver não
   * entrega, e é a escola que descobre. */
  const PERFIS = {
    livre:    { tetoJanelas: 3, minimoPorPeriodo: 2, folgaComparecimentos: 2 },
    moderado: { tetoJanelas: 2, minimoPorPeriodo: 3, folgaComparecimentos: 1 },
    ajustado: { tetoJanelas: 2, minimoPorPeriodo: 4, folgaComparecimentos: 0 }
  };

  /* ⚠️ O "ajustado" aperta o PISO POR IDA (4 aulas), não o teto de janelas —
   * e isso foi MEDIDO, não escolhido. A primeira versão dele pedia tudo ao
   * mesmo tempo (janelas 1, piso 3, folga 0) e saía PIOR que o moderado: 152
   * idas e 15 janelas contra 151 e 13, com 4× mais tempo de busca. O custo
   * inicial dobrava (15.092 contra 7.571) e o recozimento não chegava perto
   * do ótimo — perfil que promete apertar e entrega pior é pior que não ter
   * perfil. Com o piso em 4 e as janelas em 2, a mesma escola sai com 144
   * idas e 25 a mais (contra 152 e 33 do moderado). 🚫 Não volte a apertar as
   * três coisas juntas: elas competem, e o piso é o que de fato junta as
   * viagens. */

  /* ─────────────────────────── estado ─────────────────────────── */
  let LINHAS = [], POR_UNIDADE = new Map(), worker = null, ULTIMO = null, SEMENTE = 12345;

  function aplicarPerfil(nome) {
    const p = PERFIS[nome];
    if (!p) return;
    $('#selJan').value = String(p.tetoJanelas);
    $('#selPiso').value = String(p.minimoPorPeriodo);
    $('#selFolga').value = String(p.folgaComparecimentos);
    rotularPerfil(nome);
  }
  /* o rótulo diz, por extenso, o que está valendo — inclusive quando a pessoa
   * mexeu num número e o conjunto deixou de ser um perfil */
  function rotularPerfil(nome) {
    const jan = $('#selJan').value, piso = $('#selPiso').value, fol = $('#selFolga').value;
    const txt = `(janelas: ${jan === '5' ? 'até 5' : jan}, mínimo ${piso} aula(s) por ida, `
      + `${fol === '9' ? 'idas livres' : fol + ' ida(s) a mais'})`;
    $('#rotPerfil').textContent = (nome ? '' : 'ajustado por você ') + txt;
  }
  function perfilDosCampos() {
    for (const [nome, p] of Object.entries(PERFIS)) {
      if (String(p.tetoJanelas) === $('#selJan').value
       && String(p.minimoPorPeriodo) === $('#selPiso').value
       && String(p.folgaComparecimentos) === $('#selFolga').value) return nome;
    }
    return null;
  }

  function dizer(html, cls) {
    $('#painel').innerHTML = html ? `<div class="${cls || 'hr-aviso'}">${html}</div>` : '';
  }
  function prog(txt) { $('#prog').innerHTML = txt || ''; }


  /* ═══════════════ disponibilidade do professor ═══════════════
   *
   * ⚠️ Este dado NÃO EXISTE no sistema. O GPR diz quantas aulas o professor
   * tem e em que turma; em que HORÁRIO ele pode vir à escola, ninguém sabe —
   * hoje isso vive na cabeça do gestor e nos papéis da atribuição. Quem
   * informa é a escola, aqui.
   *
   * ⚠️ A marcação é POR ESCOLA, não do professor (decisão da SME em
   * 2026-11-29): "de quarta-feira ele está disponível para a escola A, porque
   * é mais perto de onde ele está, e não está disponível para a escola B".
   * A chave é (unidade, professor) e as unidades não se falam.
   * 🚫 Não acrescente aviso de CONFLITO entre escolas: isso ensina errado,
   * sugerindo que a disponibilidade deveria ser a mesma nas duas. Conciliar
   * as agendas é outra pergunta e outro momento.
   *
   * ⚠️ Por enquanto ela fica NO NAVEGADOR (decisão da SME em 2026-11-30, para
   * a homologação começar sem esperar tabela): quem marca num computador não
   * vê a marcação do outro — a mesma limitação que o Planejamento da
   * Atribuição já tem e diz. A tela escreve isso por extenso; 🚫 não a
   * esconda. Guardar no banco exige tabela com RLS por unidade, e vai junto
   * com salvar a grade.
   *
   * A chave NÃO leva o e-mail, ao contrário do rascunho da visita: o que está
   * guardado é configuração DA UNIDADE, que qualquer pessoa da escola deve
   * encontrar ao abrir, e não o retrato de dado lido com a permissão de
   * alguém. O conteúdo é código de professor e nível, nunca nome. */

  const DISP_CHAVE = 'mapa_horario_disp_v1';
  const NIVEIS = ['livre', 'evitar', 'proibido'];
  let DISP = {};        // { profId: Array(slots) }
  let ESC = null;       // { lista, matriz } da última escola montada
  let DISP_UNI = null, DISP_SEL = 0, DISP_PINCEL = 'proibido';

  /* ⚠️ desde 2026-12-08 a chave leva o ANO (ver `LS`): a disponibilidade de
   * 2026 não é a de 2027 — os professores costumam ser outros */
  function dispChave(uni) { return chaveLocal(DISP_CHAVE, uni); }

  /* ⚠️ Guardado COMPACTO (só os slots não-livres), com o tamanho da matriz
   * junto. É ele que deixa a tela perceber que a escola passou de 6 para 7
   * aulas por dia depois de alguém marcar — aplicar a lista antiga proibiria
   * horários ao acaso, calada. 🚫 Não "ajuste" cortando ou completando. */
  function dispCarregar(uni, slots) {
    DISP = {}; DISP_UNI = uni;
    let g = null;
    try { g = JSON.parse(LS.get(DISP_CHAVE, uni) || 'null'); } catch (e) {}
    if (!g || g.slots !== slots) return !!(g && g.slots !== slots);
    for (const id of Object.keys(g.prof || {})) {
      const m = new Array(slots).fill('livre');
      for (const s of g.prof[id].p || []) if (s < slots) m[s] = 'proibido';
      for (const s of g.prof[id].e || []) if (s < slots) m[s] = 'evitar';
      DISP[id] = m;
    }
    return false;
  }

  function dispGravar() {
    if (!DISP_UNI || !ESC) return;
    const prof = {};
    for (const id of Object.keys(DISP)) {
      const p = [], e = [];
      DISP[id].forEach((v, s) => { if (v === 'proibido') p.push(s); else if (v === 'evitar') e.push(s); });
      if (p.length || e.length) prof[id] = { p, e };
    }
    try {
      if (Object.keys(prof).length)
        LS.set(DISP_CHAVE, DISP_UNI, JSON.stringify({ slots: ESC.matriz.slots, prof }));
      else LS.del(DISP_CHAVE, DISP_UNI);
    } catch (e) {}
  }

  function dispDe(id) {
    if (!DISP[id]) DISP[id] = new Array(ESC.matriz.slots).fill('livre');
    return DISP[id];
  }

  /* ⚠️ A CONTA, que é o coração desta tela, e ela é ARITMÉTICA: roda a cada
   * clique, sem solver. Quem marca mais do que cabe precisa saber na hora,
   * senão culpa o programa por uma impossibilidade que acabou de criar. */
  function dispContar(p) {
    const m = DISP[p.id];
    if (!m) {
      /* ⚠️ O horário em que ele está em OUTRA unidade não é horário livre
       * aqui: a conta "cabe?" tem de descontá-lo, senão diz "cabe com folga"
       * para quem não cabe. */
      const ext = extMapa(ESC.matriz)[p.id], dsl = deslMapa(ESC.matriz)[p.id];
      const preso = s => (ext && ext.has(s)) || (dsl && dsl.has(s) && dsl.get(s).duro);
      const n = slotsReais(ESC.matriz).filter((v, s) => v && !preso(s)).length;
      return { livres: n, evitar: 0, cabem: n, faltam: p.aulas - n, forcadas: 0 }; }
    /* ⚠️ SÓ OS HORÁRIOS QUE EXISTEM. Com faixas de tamanhos diferentes (a
     * Etapa integral: 5 de manhã, 2 no intermediário, 4 à tarde) a matriz tem
     * 75 posições e 55 horários; contar as 75 diria "cabe com folga" para
     * quem não cabe. */
    const real = slotsReais(ESC.matriz), ext = extMapa(ESC.matriz)[p.id];
    const dsl = deslMapa(ESC.matriz)[p.id];
    let livres = 0, evitar = 0;
    for (let s = 0; s < m.length; s++) {
      if (!real[s] || (ext && ext.has(s))) continue;
      /* o horário de trânsito (ou de volta) até outra unidade que CONFIRMOU
       * também não é horário livre aqui, pelo mesmo motivo */
      if (dsl && dsl.has(s) && dsl.get(s).duro) continue;
      if (m[s] === 'livre') livres++; else if (m[s] === 'evitar') evitar++;
    }
    return { livres, evitar, cabem: livres + evitar,
             faltam: p.aulas - (livres + evitar),
             forcadas: Math.max(0, p.aulas - livres) };
  }

  function dispMarcados() {
    return Object.keys(DISP).filter(id => DISP[id].some(v => v !== 'livre')).length;
  }

  function dispRotulo() {
    const n = dispMarcados();
    $('#rotDisp').textContent = n
      ? `(${n} professor(es) com horário marcado)`
      : '(ninguém marcado — todos podem em qualquer horário)';
  }

  function dispDesenhar() {
    if (!ESC) return;
    const m = ESC.matriz, lista = ESC.lista;
    if (DISP_SEL >= lista.length) DISP_SEL = 0;
    const p = lista[DISP_SEL];
    const c = dispContar(p);

    const itens = lista.map((x, i) => {
      const k = dispContar(x);
      const [cls, rot] = k.faltam > 0 ? ['st-im', 'não cabe']
        : k.forcadas > 0 ? ['st-ap', k.forcadas + ' forçada' + (k.forcadas > 1 ? 's' : '')]
        : ['st-ok', 'ok'];
      const nx = (extMapa(m)[x.id] || new Map()).size;
      return `<button type="button" class="dp-item${i === DISP_SEL ? ' on' : ''}" data-i="${i}">`
        + `<span class="nm">${esc(x.nome)}`
        + (nx ? `<small class="ox">${nx} horário(s) em outra unidade</small>` : '') + `</span>`
        + `<span class="st ${cls}">${rot}</span></button>`;
    }).join('');

    let conta;
    if (c.faltam > 0) {
      conta = `<div class="dp-conta im"><b>Não cabe.</b> ${p.aulas} aulas nesta escola e `
        + `${c.cabem} horário(s) liberado(s) — faltam ${c.faltam}.<br>`
        + `<span class="text-muted">Enquanto estiver assim a grade não existe. Libere horários, `
        + `ou a atribuição dele precisa mudar.</span></div>`;
    } else if (c.forcadas > 0) {
      conta = `<div class="dp-conta ap">Cabe, mas apertado: <b>${p.aulas}</b> aulas para `
        + `<b>${c.livres}</b> horário(s) livre(s) — <b>${c.forcadas}</b> vão cair no que ele `
        + `<b>prefere não ter</b>.<br><span class="text-muted">Não é impedimento: ele aceita. `
        + `Para evitar, libere mais ${c.forcadas} horário(s).</span></div>`;
    } else {
      conta = `<div class="dp-conta ok"><b>Cabe com folga.</b> ${p.aulas} aulas para `
        + `<b>${c.livres}</b> horário(s) livre(s)`
        + (c.evitar ? ` (e ${c.evitar} que ele prefere não ter)` : '') + `.</div>`;
    }

    /* a grade: uma coluna por PERÍODO (turno · dia), que é a unidade da
     * matriz — manhã e tarde de segunda são colunas diferentes */
    const nPer = m.dias.length * m.turnos.length;
    const rotPer = d => (m.turnos.length > 1 ? m.turnos[Math.floor(d / m.dias.length)] + '·' : '')
      + m.dias[d % m.dias.length];
    let g = '<table class="dpg"><tr><th class="pos"></th>'
      + Array.from({ length: nPer }, (_, d) => `<th>${rotPer(d)}</th>`).join('') + '</tr>';
    const mm = dispDe(p.id), real = slotsReais(m), ext = extMapa(m)[p.id] || new Map();
    const dsl = deslMapa(m)[p.id] || new Map();
    for (let i = 0; i < m.posicoesPorDia; i++) {
      g += `<tr${i === m.recreioApos ? ' class="recreio"' : ''}><th class="pos">${i + 1}ª</th>`;
      for (let d = 0; d < nPer; d++) {
        const s = d * m.posicoesPorDia + i, v = mm[s];
        /* ⚠️ A faixa curta NÃO ganha célula: no intermediário da Etapa
         * integral existem 2 horários, e oferecer 5 convidaria a marcar
         * horário que não existe — marcação que não restringe nada e que a
         * conta ao lado teria de descontar. */
        if (!real[s]) { g += '<td class="fora"></td>'; continue; }
        /* ⚠️ O horário em OUTRA unidade não é botão: é fato que a outra
         * escola publicou ao confirmar, e quem o libera é ela, não esta tela. */
        if (ext.has(s)) {
          const u = ext.get(s);
          g += `<td class="ext" title="${esc('aula na unidade ' + uniOficial(u))}">`
            + `<span class="dpx">${esc(uniCurta(u))}</span></td>`;
          continue;
        }
        /* ⚠️ a aula de trânsito até a outra unidade (ou o horário entre duas
         * aulas dela) também é fato da agenda dele, não marcação desta escola */
        if (dsl.has(s) && dsl.get(s).duro) {
          const x = dsl.get(s);
          g += `<td class="ext" title="${esc(rotDesl(x))}"><span class="dpx">`
            + `${x.tipo === 'transito' ? 'trânsito' : 'volta'}</span></td>`;
          continue;
        }
        const txt = v === 'proibido' ? 'não pode' : (v === 'evitar' ? 'prefere não' : '·');
        g += `<td><button type="button" class="dpc ${v}" data-s="${s}">${txt}</button></td>`;
      }
      g += '</tr>';
    }
    g += '</table>';

    const turnoBt = m.turnos.length > 1
      ? m.turnos.map(t => `<button type="button" class="bt" data-turno="${t}">turno ${t}</button>`).join('')
      : '';

    $('#dispCorpo').innerHTML =
      `<p class="small text-muted mb-2">Marque onde o professor <b>não pode</b> vir, ou onde ele
       <b>prefere não</b> ter aula. O que não for marcado fica livre. A marcação vale
       <b>só para esta unidade</b> e fica <b>guardada neste navegador</b> — quem abrir a tela
       noutro computador não a verá. Os horários com o <b>nome de outra unidade</b> são
       aulas que ele já tem lá, num horário que aquela unidade confirmou: aqui eles não
       podem ser usados.</p>
       <div class="dp">
         <div class="dp-lista">${itens}</div>
         <div class="dp-painel">
           <div class="fw-bold" style="font-size:.9rem">${esc(p.nome)}</div>
           <div class="small text-muted">${p.aulas} aula(s) nesta escola${p.ehRegente ? ' · regente de ' + esc(p.turmaFixa || '') : ''}</div>
           ${conta}
           <div class="dp-pincel">
             <span class="text-muted">Pincel:</span>
             ${NIVEIS.slice().reverse().map(n => `<button type="button" class="bt${n === DISP_PINCEL ? ' on' : ''}" data-nivel="${n}">`
               + (n === 'proibido' ? 'não pode' : n === 'evitar' ? 'prefere não' : 'livre') + '</button>').join('')}
             <span class="text-muted ms-2">Aplicar em:</span>
             ${m.dias.map((d, i) => `<button type="button" class="bt" data-dia="${i}">${d}</button>`).join('')}
             ${turnoBt}
             <button type="button" class="bt" data-tudo="1">tudo</button>
             <button type="button" class="bt" data-limpar="1">limpar</button>
           </div>
           ${g}
         </div>
       </div>`;

    $('#dispCorpo').querySelectorAll('.dp-item').forEach(b =>
      b.addEventListener('click', () => { DISP_SEL = +b.dataset.i; dispDesenhar(); }));
    $('#dispCorpo').querySelectorAll('[data-nivel]').forEach(b =>
      b.addEventListener('click', () => { DISP_PINCEL = b.dataset.nivel; dispDesenhar(); }));
    $('#dispCorpo').querySelectorAll('.dpc').forEach(b =>
      b.addEventListener('click', () => {
        const s = +b.dataset.s;
        /* clicar no que já está aplicado libera — senão não haveria como
         * desfazer sem trocar o pincel */
        mm[s] = (mm[s] === DISP_PINCEL) ? 'livre' : DISP_PINCEL;
        dispMudou();
      }));
    const pintar = slots => {
      const ok = slotsReais(m);
      for (const s of slots) if (ok[s] && !ext.has(s)) mm[s] = DISP_PINCEL;
      dispMudou();
    };
    $('#dispCorpo').querySelectorAll('[data-dia]').forEach(b =>
      b.addEventListener('click', () => {
        /* o mesmo dia de calendário nos DOIS turnos: é assim que a pessoa
         * fala ("ele não vem na quarta"), e separar por turno já é o clique
         * em "turno M" */
        const i = +b.dataset.dia, alvo = [];
        for (let t = 0; t < m.turnos.length; t++)
          for (let k = 0; k < m.posicoesPorDia; k++)
            alvo.push((t * m.dias.length + i) * m.posicoesPorDia + k);
        pintar(alvo);
      }));
    $('#dispCorpo').querySelectorAll('[data-turno]').forEach(b =>
      b.addEventListener('click', () => {
        const t = m.turnos.indexOf(b.dataset.turno), base = t * m.dias.length * m.posicoesPorDia;
        pintar(Array.from({ length: m.dias.length * m.posicoesPorDia }, (_, k) => base + k));
      }));
    const bt = $('#dispCorpo').querySelector('[data-tudo]');
    if (bt) bt.addEventListener('click', () => pintar(Array.from({ length: m.slots }, (_, s) => s)));
    const bl = $('#dispCorpo').querySelector('[data-limpar]');
    if (bl) bl.addEventListener('click', () => { mm.fill('livre'); dispMudou(); });
    dispRotulo();
  }

  function dispMudou() { dispGravar(); dispDesenhar(); }

  /* ⚠️ A escola é montada ASSIM QUE a unidade é escolhida, num Worker que
   * para em seguida (`soEscola`): a lista de professores e a matriz só
   * existem depois de montar, e a disponibilidade se marca sobre elas. Montar
   * custa milissegundos; é o solver que custa o tempo de busca. */
  let wMontar = null;
  /* ⚠️ `retomar` separa as DUAS vias que montam a escola, e isso não é
   * arrumação: escolher a unidade monta a escola, e é aí que a grade guardada
   * volta sozinha; GERAR também monta a escola, e ali retomar é justamente o
   * que não se quer. Medido em 2026-12-01: "Reacomodar o resto" passa fixos,
   * então não apaga o guardado, e a retomada começava NO MEIO da geração —
   * as duas escreviam no mesmo `#saida` e no mesmo `#prog`, e quem terminasse
   * por último ficava com a tela. No ensaio venceu a retomada: o gestor
   * clicava em reacomodar e recebia de volta a PRÓPRIA grade, com "grade
   * retomada deste navegador" — o botão parecia não fazer nada.
   * 🚫 Não chame esta função com `retomar` pela via da geração. */
  function guardarEscola(m, uni, retomar) {
    if (!m.matriz || !m.lista) return;
    ESC = { lista: m.lista, matriz: m.matriz };
    /* a barra diz os compartilhados POR NOME, e os nomes estão nesta lista:
     * ela pode ter sido desenhada antes, quando o banco respondeu primeiro */
    confBarra();
    const descartou = dispCarregar(uni, m.matriz.slots);
    DISP_SEL = 0;
    $('#detDisp').hidden = false;
    dispDesenhar();
    /* ⚠️ Marcação feita para outra matriz é DESCARTADA, e a tela diz. Trocar
     * "aulas por dia" muda quantos horários a semana tem; aproveitar a lista
     * antiga proibiria horários ao acaso, calada. */
    if (descartou) dizer('A disponibilidade marcada antes era para uma grade de outro '
      + 'tamanho (o número de aulas por dia mudou) e foi descartada. Marque de novo.', 'hr-aviso');

    /* a grade que ficou no navegador — ou a confirmada no banco — volta
     * sozinha, se for desta escola e desta matriz */
    if (!retomar) return;
    retomarGuardada(m, uni);
  }

  /* ⚠️ DUAS grades podem voltar, e a regra entre elas é a DATA: a editada
   * neste navegador vence só se for MAIS NOVA que a confirmação. Sem isso,
   * um computador em que alguém mexeu na semana passada mostraria a edição
   * velha por cima do horário que a escola confirmou noutro computador
   * ontem. E a geração que a pessoa disparou enquanto o banco respondia
   * vence as duas (`GERACAO`). */
  let GERACAO = 0;
  async function retomarGuardada(m, uni) {
    const minha = GERACAO;
    let g = null;
    try { g = JSON.parse(LS.get(ED_CHAVE, uni) || 'null'); } catch (e) {}
    const serve = g && g.slots === m.matriz.slots && Array.isArray(g.turmas)
      && Array.isArray(m.turmasIds) && g.turmas.length === m.turmasIds.length
      && g.turmas.every((id, i) => id === m.turmasIds[i]);
    if (!serve && g) { LS.del(ED_CHAVE, uni); }
    try { await CARGA_BANCO; } catch (e) {}
    if (minha !== GERACAO || $('#selUni').value !== uni) return;
    const doBanco = CONF && CONF.slots === m.matriz.slots ? CONF : null;
    /* ⚠️ A CONFIRMADA vence a sugestão sempre (é a decisão da escola); a
     * sugestão só abre quando não há confirmada, e perde para a edição deste
     * navegador feita DEPOIS dela. */
    const sugerida = !doBanco && SUG && SUG.slots === m.matriz.slots ? SUG : null;
    const dataBanco = doBanco ? doBanco.confirmada_em : (sugerida ? sugerida.gerada_em : null);
    const localVence = serve && (!dataBanco || (g.ts && g.ts > Date.parse(dataBanco)));
    if (localVence) {
      prog('<i class="bi bi-hourglass-split"></i> retomando a grade que você estava editando…');
      edRetomar(uni, g, pacote => {
        if (minha !== GERACAO) return;
        ED.fixos = new Set(g.fixos || []);
        ED.mexeu = g.mexeu || 0;
        ED.versao = g.versao || null;
        desenhar(pacote, uni);
        prog(`grade retomada deste navegador`
          + (ED.versao ? ` (versão «${esc(ED.versao.nome)}»)` : '') + ` · ${g.mexeu || 0} ajuste(s) à mão · `
          + `${ED.fixos.size} horário(s) fixado(s) · `
          + 'use <b>Gerar grade</b> para começar do zero');
        $('#btnOutra').disabled = false;
      });
      return;
    }
    if (serve) { LS.del(ED_CHAVE, uni); }
    if (!doBanco && sugerida) {
      prog('<i class="bi bi-hourglass-split"></i> abrindo a sugestão da Secretaria…');
      edRetomar(uni, { gradeSemantica: sugerida.grade }, pacote => {
        if (minha !== GERACAO) return;
        ED.fixos = new Set(); ED.mexeu = 0;
        desenhar(pacote, uni);
        prog(`<i class="bi bi-lightbulb"></i> sugestão da Secretaria de ${esc(dataHora(sugerida.gerada_em))}, `
          + 'aberta do banco · altere o que quiser e confirme, ou use <b>Gerar grade</b> para começar do zero');
        if (pacote.reposicionadas || pacote.outroProfessor)
          dizer('A planilha mudou desde a sugestão: '
            + (pacote.reposicionadas ? `${pacote.reposicionadas} aula(s) foram para um horário vago da turma` : '')
            + (pacote.reposicionadas && pacote.outroProfessor ? ' e ' : '')
            + (pacote.outroProfessor ? `${pacote.outroProfessor} estão com outro professor` : '')
            + '. Confira antes de confirmar.', 'hr-aviso');
        $('#btnOutra').disabled = false;
        confBarra();
      });
      return;
    }
    if (!doBanco) return;
    prog('<i class="bi bi-hourglass-split"></i> abrindo o horário confirmado…');
    edRetomar(uni, { gradeSemantica: doBanco.grade }, pacote => {
      if (minha !== GERACAO) return;
      ED.fixos = new Set(); ED.mexeu = 0;
      desenhar(pacote, uni);
      prog(`horário confirmado em ${esc(dataHora(doBanco.confirmada_em))}, aberto do banco · `
        + 'use <b>Gerar grade</b> para começar do zero');
      /* ⚠️ A planilha muda todo dia útil. O que mudou desde a
       * confirmação NÃO some da grade (o Worker põe a aula num horário vago
       * da turma), mas a pessoa tem de saber que o horário confirmado já
       * não é exatamente o que está na tela. */
      if (pacote.reposicionadas || pacote.outroProfessor) {
        dizer('A planilha mudou desde a confirmação: '
          + (pacote.reposicionadas ? `${pacote.reposicionadas} aula(s) foram para um horário vago da turma` : '')
          + (pacote.reposicionadas && pacote.outroProfessor ? ' e ' : '')
          + (pacote.outroProfessor ? `${pacote.outroProfessor} aula(s) estão com outro professor` : '')
          + '. Confira a grade e confirme de novo.', 'hr-aviso');
      }
      $('#btnOutra').disabled = false;
      confBarra();
    });
  }

  function montarEscola(uni) {
    if (wMontar) { wMontar.terminate(); wMontar = null; }
    if (wConf) { wConf.terminate(); wConf = null; }
    ATUAL = null; ED = { uni, sel: null, fixos: new Set(), onde: [], mexeu: 0, linhas: null, versao: null };
    ESC = null; $('#detDisp').hidden = true; $('#rotDisp').textContent = '';
    EXT_CACHE = null; DESL_CACHE = null;
    const linhas = POR_UNIDADE.get(uni) || [];
    if (!linhas.length) { $('#confBarra').hidden = true; return; }
    /* o horário confirmado e a ocupação das outras unidades chegam EM
     * PARALELO com a montagem: a lista de professores não espera o banco */
    CARGA_BANCO = carregarDoBanco(uni);
    carregarVersoes(uni);
    confBarra();
    const w = wMontar = new Worker('horario-worker.js?local=1');
    w.onmessage = ev => {
      const m = ev.data;
      if (m.tipo === 'escola') guardarEscola(m, uni, true);   // via da ESCOLHA: retoma
      if (m.tipo === 'fim' || m.tipo === 'erro') { w.terminate(); if (wMontar === w) wMontar = null; }
    };
    w.postMessage({ tipo: 'montar', registros: linhas, soEscola: true, comNome: true,
                    posicoesPorDia: $('#selPos').value ? Number($('#selPos').value) : null });
  }

  /* O que vai ao Worker: só quem tem alguma marcação. Mandar o resto seria
   * mandar `Array(60).fill('livre')` por professor, que não restringe nada. */
  function dispParaWorker() {
    const out = {};
    for (const id of Object.keys(DISP))
      if (DISP[id].some(v => v !== 'livre')) out[id] = DISP[id];
    return Object.keys(out).length ? out : null;
  }


  /* ───────── a mecânica da edição ───────── */

  /* ⚠️ A troca é sempre DENTRO da mesma turma: a aula pertence à turma, e
   * levá-la para outra mudaria a atribuição, que não é assunto desta tela.
   * Mover para um horário vago é o mesmo movimento com uma das pontas vazia
   * — é assim que o solver também move (trocar dois slots da turma). */
  function edTrocar(t, s1, s2) { edAplicar([[t, s1, s2]]); }
  /* várias trocas num ajuste só — a grade do professor troca duas aulas de
   * turmas diferentes de uma vez (ver `edMoverDoProf`) */
  function edAplicar(trocas) {
    if (!ATUAL) return;
    const S = ATUAL.matriz.slots;
    let fez = false;
    for (const [t, s1, s2] of trocas) {
      if (s1 === s2) continue;
      /* horário que não existe no dia da turma não recebe aula */
      if (!existeNaTurma(ATUAL, t, s1) || !existeNaTurma(ATUAL, t, s2)) continue;
      const i1 = t * S + s1, i2 = t * S + s2;
      const a1 = ATUAL.grade[i1], a2 = ATUAL.grade[i2];
      ATUAL.grade[i1] = a2; ATUAL.grade[i2] = a1;
      /* ⚠️ As DUAS pontas ficam fixas: a pessoa escolheu onde cada uma vai, e
       * o solver que roda depois não pode desfazer nenhuma das duas. */
      ED.fixos.add(kFixo(t, s1)); ED.fixos.add(kFixo(t, s2));
      fez = true;
    }
    ED.sel = null;
    if (!fez) { edRedesenhar(); return; }
    ED.mexeu++;
    edGravar();
    edRedesenhar();
    edConferir();
  }

  function dicaModo() {
    if (ED.modo === 'disp')
      return 'Na grade do <b>professor</b>, clique num horário: livre → <b>prefere não</b> → '
        + '<b>não pode</b> → livre. É a mesma disponibilidade do painel lá de cima. '
        + '<b>Exportar para a disponibilidade</b> transforma a grade de hoje na disponibilidade dele: '
        + 'ao gerar de novo, ele vem nos mesmos horários (as turmas podem trocar).';
    return ED.modo === 'fixar'
      ? 'Clique num horário para <b>fixá-lo</b> (cadeado no canto); clique de novo para <b>soltar</b>. '
        + 'Depois, <b>Reacomodar o resto</b> gera de novo só o que não está fixado.'
      : 'Clique numa aula e depois no destino (ou arraste). O que você mover fica fixado.';
  }
  const proximaSemente = x => (x * 1103515245 + 12345) >>> 0 || 1;
  /* os fixados no formato do solver: a aula que está HOJE em cada um (pode
   * ser -1: horário que fica vago) */
  function fixosParaSolver() {
    const S = ATUAL.matriz.slots;
    return [...ED.fixos].map(k => {
      const [t, s] = k.split(':').map(Number);
      return { turma: t, slot: s, aula: ATUAL.grade[t * S + s] };
    });
  }

  /* ⚠️ O MODO "FIXAR / SOLTAR" (pedido da SME em 2026-12-04: "se eu clicar no
   * horário, ele fixa; se clicar de novo, ele solta — gostei desse horário,
   * mas tem outras coisas que não gostei, e quero rodar de novo mantendo
   * alguma coisa fixa"). O clique já é da TROCA, então fixar é um MODO, com o
   * interruptor acima das grades: no modo fixar, o clique só alterna o
   * cadeado do horário, nas grades de turma e de professor, e nada muda de
   * lugar. Quem roda de novo é "Reacomodar o resto" (ou "Outra
   * possibilidade"), que mandam os fixados ao solver. Fixar não reconta a
   * conferência: a grade não mudou. */
  function edAlternarFixo(t, s) {
    const k = kFixo(t, s);
    if (ED.fixos.has(k)) ED.fixos.delete(k); else ED.fixos.add(k);
    ED.sel = null;
    edGravar(); edRedesenhar(); edBarra();
  }
  /* todos os horários de uma turma (os do dia dela, vagos inclusive: "gostei
   * desta turma" é manter também onde ela não tem aula) */
  function horariosDaTurma(t) {
    const out = [];
    for (let s = 0; s < ATUAL.matriz.slots; s++) if (slotDaTurma(t, s)) out.push(kFixo(t, s));
    return out;
  }
  /* todas as aulas de um professor, em todas as turmas */
  function horariosDoProf(pi) {
    const R = ATUAL, S = R.matriz.slots, out = [];
    for (let t = 0; t < R.turmas.length; t++) for (let s = 0; s < S; s++) {
      const a = R.grade[t * S + s];
      if (a >= 0 && R.aulaProf[a] === pi) out.push(kFixo(t, s));
    }
    return out;
  }
  function edFixarVarios(chaves) {
    const todos = chaves.length && chaves.every(k => ED.fixos.has(k));
    for (const k of chaves) { if (todos) ED.fixos.delete(k); else ED.fixos.add(k); }
    ED.sel = null;
    edGravar(); edRedesenhar(); edBarra();
  }
  /* ⚠️ A DISPONIBILIDADE MARCADA NA GRADE DO PROFESSOR (pedido da SME em
   * 2026-12-04: "na visualização do professor, já aproveitar para marcar a
   * disponibilidade dele"). É a MESMA marcação do painel lá de cima (`DISP`,
   * guardada por unidade neste navegador), com os mesmos três níveis: o
   * clique alterna livre → prefere não → não pode → livre. Marcar "não pode"
   * num horário em que ele TEM aula não move a aula: a conferência passa a
   * acusá-la como fora da disponibilidade, e é "Reacomodar o resto" que a
   * tira de lá. O horário em que ele está em OUTRA unidade não se marca: lá
   * quem manda é a confirmação daquela escola. */
  const PROXIMO_NIVEL = { livre: 'evitar', evitar: 'proibido', proibido: 'livre' };
  function dispMudouNaGrade() {
    dispGravar();
    if (ESC) { dispRotulo(); dispDesenhar(); }
    edRedesenhar();
    edConferir();
  }
  function dispAlternarNaGrade(pi, s) {
    if (!ESC || !ATUAL) return;
    const id = ATUAL.professores[pi].id, ext = extMapa(ATUAL.matriz)[id];
    if (ext && ext.has(s)) return;
    const mm = dispDe(id);
    mm[s] = PROXIMO_NIVEL[mm[s] || 'livre'];
    dispMudouNaGrade();
  }
  /* "Exportar para a disponibilidade": a grade de HOJE vira a
   * disponibilidade dele — os horários das aulas ficam "livre" e os vagos
   * dele, "não pode". Pedido da SME em 2026-12-04: "se um horário já está
   * bom nos dias que o professor vai, eu garanto que essa é a disponibilidade
   * para quando gerar de novo; pode trocar as turmas, mas a disponibilidade
   * fica mantida". Na próxima geração ele vem exatamente nesses horários, e
   * o programa ainda pode mudar QUAL turma ele pega em cada um.
   * ⚠️ Só os horários que existem e são do turno em que ele dá aula hoje viram
   * "não pode": o turno em que ele não dá aula nenhuma nesta escola fica como
   * estava (não é a grade dele). O horário em OUTRA unidade também não se
   * toca. Desfaz-se pelo painel lá de cima ("limpar"). */
  function dispExportarDoProf(pi) {
    if (!ESC || !ATUAL) return;
    const R = ATUAL, m = R.matriz, id = R.professores[pi].id, mm = dispDe(id);
    const ext = extMapa(m)[id], real = slotsReais(m);
    const comAula = new Set(horariosDoProf(pi).map(k => +k.split(':')[1]));
    const turnosDele = new Set([...comAula].map(s => m.turnos[Math.floor(Math.floor(s / m.posicoesPorDia) / m.nDias)]));
    let livres = 0, bloqueados = 0;
    for (let s = 0; s < m.slots; s++) {
      if (!real[s] || (ext && ext.has(s))) continue;
      const tn = m.turnos[Math.floor(Math.floor(s / m.posicoesPorDia) / m.nDias)];
      if (comAula.has(s)) { mm[s] = 'livre'; livres++; }
      else if (turnosDele.has(tn)) { mm[s] = 'proibido'; bloqueados++; }
    }
    dispMudouNaGrade();
    prog(`disponibilidade de ${esc(nomeLegivel(R.professores[pi].nome))}: os ${livres} horários das aulas `
      + `de hoje ficaram <b>livres</b> e os ${bloqueados} vagos, <b>não pode</b>. Ao gerar de novo, ele vem `
      + 'nesses mesmos horários (as turmas podem trocar). Para desfazer, use "limpar" no painel de disponibilidade.');
  }

  /* o botão do cabeçalho de cada grade, só no modo fixar */
  function botaoFixarTudo(chaves, attr, rotFixar, rotSoltar) {
    if (ED.modo !== 'fixar' || !chaves.length) return '';
    const todos = chaves.every(k => ED.fixos.has(k));
    return ` <button type="button" class="hg-fixtudo nao-imprime" ${attr}>`
      + `<i class="bi bi-${todos ? 'unlock' : 'lock'}"></i> ${todos ? rotSoltar : rotFixar}</button>`;
  }

  /* o horário existe no dia DESTA turma? (o turno dela, e a posição dentro
   * do dia dela — a integral da tarde tem 4 aulas numa faixa de 5) */
  function slotDaTurma(t, s) { return ATUAL ? existeNaTurma(ATUAL, t, s) : false; }
  /* ⚠️ O dia da turma pode mudar de TAMANHO de um dia para o outro: a turma
   * de PEB I de 28 aulas tem 6, 5, 6, 5 e 6 (`porDia`, regra da SME de
   * 2026-12-08) — a 6ª de terça e de quinta não existe para ela. */
  function existeNaTurma(R, t, s) {
    const m = R.matriz, tu = R.turmas[t];
    const per = Math.floor(s / m.posicoesPorDia), i = s % m.posicoesPorDia;
    const turno = m.turnos[Math.floor(per / m.nDias)];
    if (turno !== (tu.turno || m.turnos[0])) return false;
    let lim = Math.min(posDaFaixa(m, turno), tu.posicoes > 0 ? tu.posicoes : Infinity);
    const d = per % m.nDias;
    if (tu.porDia && tu.porDia[d] > 0) lim = Math.min(lim, tu.porDia[d]);
    return i < lim;
  }

  /* ⚠️ A EDIÇÃO NA GRADE DO PROFESSOR (pedido da SME em 2026-12-04: "às
   * vezes o professor tem horário mais restrito, e já resolvo a vida dele
   * na visualização por professor"). O movimento continua sendo o MESMO da
   * grade de turma — trocar dois horários DENTRO da turma da aula —, só
   * escolhido pelo lado do professor:
   * - destino vago na grade dele: a aula vai para lá, e o que a turma tinha
   *   naquele horário (aula de outro professor, ou nada) vem para o lugar
   *   antigo;
   * - destino com outra aula DELE, em outra turma: as duas trocam de horário,
   *   cada uma dentro da própria turma (duas trocas num ajuste só), e ele
   *   continua com as mesmas aulas.
   * 🚫 Nunca muda a aula de turma nem de professor: isso é atribuição.
   * Horário que não existe no dia da turma é recusado COM o motivo — é o
   * único caso em que a troca não acontece, porque ela não tem onde cair. */
  function edMoverDoProf(sel, t2, s2) {
    const R = ATUAL;
    if (!slotDaTurma(sel.t, s2)) {
      ED.sel = null; edRedesenhar();
      prog(`<span class="ruim">A turma ${esc(R.turmas[sel.t].id)} não tem aula nesse horário `
        + '(é de outro turno, ou passa do dia dela). Escolha um horário do turno da turma.</span>');
      return;
    }
    if (t2 != null && t2 !== sel.t) {
      if (!slotDaTurma(t2, sel.s)) {
        ED.sel = null; edRedesenhar();
        prog(`<span class="ruim">A turma ${esc(R.turmas[t2].id)} não tem aula no horário de origem `
          + '— as duas aulas não podem trocar de lugar.</span>');
        return;
      }
      edAplicar([[sel.t, sel.s, s2], [t2, s2, sel.s]]);
      return;
    }
    edAplicar([[sel.t, sel.s, s2]]);
  }
  function edCliqueProf(p, t, s) {
    if (ED.modo === 'fixar') { if (t != null) edAlternarFixo(t, s); return; }
    if (ED.modo === 'disp') { dispAlternarNaGrade(p, s); return; }
    const sel = ED.sel;
    if (sel && sel.p === p) {
      if (t === sel.t && s === sel.s) { ED.sel = null; edRedesenhar(); return; }   // desmarcar
      edMoverDoProf(sel, t, s);
      return;
    }
    if (t == null) return;           // horário vago sem nada selecionado
    ED.sel = { t, s, p };
    edRedesenhar();
  }

  function edClique(t, s) {
    if (ED.modo === 'fixar') { edAlternarFixo(t, s); return; }
    if (ED.modo === 'disp') return;     // a disponibilidade se marca na grade do PROFESSOR
    if (ED.sel && ED.sel.t === t) { edTrocar(t, ED.sel.s, s); return; }
    /* ⚠️ Clicar numa turma diferente não troca — ele só muda a seleção. Trocar
     * entre turmas trocaria a aula de dono. */
    ED.sel = { t, s };
    edRedesenhar();
  }

  /* ⚠️ Um worker SÓ para conferir, vivo entre as edições: criar um a cada
   * clique custaria o `importScripts` dos cinco arquivos de regra, e a
   * pessoa está arrastando cartão. */
  function edConferir() { edConferirAgora(); }
  /* a mesma conferência, com uma promessa: confirmar o horário precisa
   * ESPERAR a recontagem contra a ocupação que acabou de ser relida */
  function edConferirAgora() {
    if (!ATUAL || !ED.linhas) return Promise.resolve();
    if (!wConf) wConf = new Worker('horario-worker.js?local=1');
    return new Promise(res => {
    wConf.onmessage = ev => {
      const m = ev.data;
      if (m.tipo !== 'conferencia') return;
      ATUAL.auditoria = m.auditoria;
      ATUAL.ocupProf = m.ocupProf;
      ATUAL.grade = m.grade;
      ED.onde = m.auditoria.onde || [];
      edRedesenhar();
      edBarra();
      atualizarConferencia(ATUAL.auditoria);
      confBarra();
      res();
    };
    wConf.postMessage({ tipo: 'montar', conferir: true, registros: ED.linhas,
      comNome: true, grade: Array.from(ATUAL.grade), marcacoes: dispParaWorker(),
      ocupacaoExterna: ocupParaWorker(),
      ocupacaoSugerida: ocupSugParaWorker(),
      posicoesPorDia: $('#selPos').value ? Number($('#selPos').value) : null,
      tetoJanelas: Number($('#selJan').value),
      minimoPorPeriodo: Number($('#selPiso').value),
      folgaComparecimentos: $('#selFolga').value === '9' ? 999 : Number($('#selFolga').value) });
    });
  }

  /* a tabela de conferência é a MESMA; só os números mudam */
  function atualizarConferencia(au) {
    const t = $('#saida .hr-aud');
    if (!t) return;
    const põe = (re, v, soAviso) => {
      for (const tr of t.querySelectorAll('tr')) {
        if (!re.test(tr.children[0].textContent)) continue;
        tr.children[1].textContent = v;
        tr.children[1].className = v === 0 || v === '0' ? 'bom' : (soAviso ? 'aviso' : 'ruim');
      }
    };
    põe(/duas turmas ao mesmo tempo/, au.conflitos, false);
    põe(/fora da disponibilidade/, dispSoDe(au), false);
    põe(/aula em outra unidade/, au.emOutraEscola || 0, false);
    põe(/aula de trânsito/, au.emTransito || 0, false);
    põe(/vai e volta entre unidades/, (au.voltaOutra || 0) + (au.vaiEVolta || 0), false);
    põe(/deslocamento.*sugerid/, au.deslocSugestao || 0, true);
    põe(/sugerido para outra unidade/, au.emSugestaoOutra || 0, true);
    põe(/três aulas seguidas/, au.triplaIndevida, false);
    põe(/mais de 2 da mesma disciplina/, au.tresNoDia, false);
    põe(/disciplina picada/, au.picadas, true);
    põe(/janelas de professor/, au.janelas, true);
    põe(/maior janela/, au.maiorJanela, true);
    põe(/uma aula só/, au.idasDe1Aula, true);
    const w = $('#blocosExternos');
    if (w && ATUAL) w.innerHTML = blocoChoques(ATUAL) + blocoAvisosSugestao(ATUAL);
  }

  function edBarra() {
    const b = $('#edBarra');
    if (!b) return;
    const au = ATUAL && ATUAL.auditoria;
    const duro = au ? (au.conflitos + au.foraDaDisponibilidade
      + au.triplaIndevida + au.tresNoDia + (au.vaiEVolta || 0)) : 0;
    /* ⚠️ A barra aparece também SÓ COM FIXADOS, sem troca nenhuma: fixar o
     * que gostou e gerar o resto de novo é o caminho do modo "Fixar / soltar"
     * (pedido da SME em 2026-12-04). */
    b.hidden = !ED.mexeu && !ED.fixos.size;
    if (b.hidden) return;
    b.innerHTML =
      (ED.mexeu ? `<b>${ED.mexeu} ajuste${ED.mexeu > 1 ? 's' : ''} à mão</b> · ` : '')
      + `<b>${ED.fixos.size} horário${ED.fixos.size > 1 ? 's' : ''} fixado${ED.fixos.size > 1 ? 's' : ''}</b>`
      + (duro
          ? ` · <b class="hg-ruim">${duro} problema${duro > 1 ? 's' : ''} na grade</b>`
          : ' · <b class="hg-bom">sem problema</b>')
      + ' <button type="button" class="hr-aba" id="edReacomodar" title="gera de novo o que não está '
      + 'fixado; o que está fixado fica onde está">'
      + '<i class="bi bi-magic"></i> Reacomodar o resto</button>'
      + (ED.fixos.size ? ' <button type="button" class="hr-aba" id="edSoltarFixos" title="a grade fica '
        + 'como está; só deixa de haver horário fixado">Soltar todos os fixados</button>' : '')
      + (ED.mexeu ? ' <button type="button" class="hr-aba" id="edSoltar">Desfazer os ajustes</button>' : '');
    $('#edReacomodar').addEventListener('click', () => {
      /* ⚠️ Reacomodar NÃO desfaz o que foi posto à mão: ele manda os fixos ao
       * solver, que reorganiza só o resto. É o pedido da SME — "depois que
       * mexer, roda o solver de novo para corrigir os conflitos".
       * ⚠️ E vai com SEMENTE NOVA: com só horários fixados (nenhuma troca), a
       * mesma semente sobre a mesma grade devolveria o MESMO arranjo, e o
       * botão pareceria não fazer nada. */
      SEMENTE = proximaSemente(SEMENTE);
      gerar(ED.uni, SEMENTE, fixosParaSolver());
    });
    const bsf = $('#edSoltarFixos');
    if (bsf) bsf.addEventListener('click', () => {
      ED.fixos.clear(); ED.sel = null;
      edGravar(); edRedesenhar(); edBarra();
    });
    const bs = $('#edSoltar');
    if (bs) bs.addEventListener('click', () => {
      LS.del(ED_CHAVE, ED.uni);
      ED.fixos.clear(); ED.onde = []; ED.mexeu = 0; ED.sel = null;
      gerar(ED.uni, SEMENTE);
    });
  }

  /* ⚠️ RETOMAR é o que fecha o ciclo da edição guardada: sem ele a grade
   * ficava no navegador e nunca voltava, porque o único caminho para ver uma
   * grade é "Gerar", e gerar começa do zero. E 🚫 não chame o solver para
   * mostrar o que já existe: além da espera, ele devolveria OUTRA grade. */
  function edRetomar(uni, guardada, aoPronto) {
    const linhas = POR_UNIDADE.get(uni) || [];
    ED.linhas = linhas; ED.uni = uni;
    const w = new Worker('horario-worker.js?local=1');
    w.onmessage = ev => {
      const m = ev.data;
      if (m.tipo === 'conferencia') { w.terminate(); aoPronto(m); }
      else if (m.tipo === 'erro' || m.tipo === 'fim') w.terminate();
    };
    w.postMessage({ tipo: 'montar', conferir: true, registros: linhas, comNome: true,
      /* o sentido de cada célula quando ele existe; o índice cru é o formato
       * antigo do navegador, de antes de 2026-12-04 */
      grade: guardada.sem ? null : guardada.grade,
      gradeSemantica: guardada.sem || guardada.gradeSemantica || null,
      marcacoes: dispParaWorker(), ocupacaoExterna: ocupParaWorker(),
      ocupacaoSugerida: ocupSugParaWorker(),
      posicoesPorDia: $('#selPos').value ? Number($('#selPos').value) : null,
      tetoJanelas: Number($('#selJan').value),
      minimoPorPeriodo: Number($('#selPiso').value),
      folgaComparecimentos: $('#selFolga').value === '9' ? 999 : Number($('#selFolga').value) });
  }

  /* redesenha só o painel aberto, mantendo a aba */
  let edPaineis = null;
  function edRedesenhar() { if (edPaineis) edPaineis(); }

  /* ───────────────────────── a grade, em HTML ─────────────────────────
   *
   * ⚠️ A grade do PROFESSOR tinha 10 colunas (M·SEG … T·SEX numa fileira
   * só) e as tabelas flutuavam lado a lado. Relato da SME em 2026-12-01:
   * "a forma que está lá para visualizar manhã e tarde está muito
   * esquisito". Hoje são SEMPRE 5 colunas — os dias da semana —, e os
   * turnos empilham em bandas, que é como uma grade de horário se lê em
   * qualquer escola. Um professor por linha. 🚫 Não volte a pôr o turno
   * nas colunas: a semana tem cinco dias, e manhã e tarde do mesmo dia são
   * a mesma coluna do calendário. */

  /* ⚠️ No PAPEL cada grade diz de que escola é. A folha pode ser recortada e
   * entregue a uma professora, e uma grade sem escola serve para a errada.
   * Na tela ela fica escondida (o cabeçalho da página já diz). */
  let UNI_PAPEL = '';

  /* ═══════════════ edição manual da grade ═══════════════
   *
   * Pedido da SME em 2026-12-01: "o gestor tirar um cartão de um lugar e ir
   * trocando as aulas de lugar, fazendo ajustes manuais, para depois ele
   * validar". As três decisões vieram dela no mesmo dia:
   *
   *   1. a troca é LIVRE — o programa só MARCA o conflito, nunca recusa o
   *      movimento. Quem está mexendo sabe o que quer; recusar um passo
   *      intermediário impede chegar ao arranjo que ela tem em mente;
   *   2. depois de mexer, o SOLVER RODA DE NOVO para corrigir o resto,
   *      congelando o que foi posto à mão (`fixos`, no solver);
   *   3. por enquanto a grade editada fica NO NAVEGADOR — o banco vem
   *      depois, junto com salvar a grade.
   *
   * ⚠️ Quem diz se há conflito é a AUDITORIA, no Worker — a mesma do fim de
   * toda geração. 🚫 Não reconte conflito aqui dentro: duas réguas divergem
   * na primeira correção, e a célula passaria a acender sem o número da
   * conferência subir, ou o contrário. */
  const ED_CHAVE = 'mapa_horario_grade_v1';
  let ED = { uni: null, sel: null, fixos: new Set(), onde: [], mexeu: 0, versao: null };
  let ATUAL = null;        // a última resposta do Worker (R), com a grade viva
  let wConf = null;        // worker de conferência, vivo entre as edições

  const kFixo = (t, s) => t + ':' + s;

  function edChave(uni) { return chaveLocal(ED_CHAVE, uni); }   // com o ANO (ver `LS`)

  /* ⚠️ Guardado por UNIDADE e com o TAMANHO da matriz junto, como a
   * disponibilidade: trocar "aulas por dia" muda quantos horários a semana
   * tem, e aplicar uma grade antiga poria aula em horário que não existe. */
  function edGravar() {
    if (!ATUAL || !ED.uni) return;
    try {
      /* ⚠️ a versão ABERTA também fica guardada: sem isso, abrir a "Versão 1"
       * e recarregar a página traria de volta a confirmada, calado */
      if (!ED.mexeu && !ED.fixos.size && !ED.versao) { LS.del(ED_CHAVE, ED.uni); return; }
      LS.set(ED_CHAVE, ED.uni, JSON.stringify({
        slots: ATUAL.matriz.slots, turmas: ATUAL.turmas.map(t => t.id),
        grade: Array.from(ATUAL.grade), sem: semDaGrade(ATUAL),
        fixos: [...ED.fixos], mexeu: ED.mexeu, versao: ED.versao || null, ts: Date.now()
      }));
    } catch (e) {}
  }

  const DIA_NOME = { SEG: 'Segunda', TER: 'Terça', QUA: 'Quarta', QUI: 'Quinta', SEX: 'Sexta' };
  /* ⚠️ 'J' é o INTERMEDIÁRIO da Etapa integral — a faixa do dia em que
   * acontecem a alimentação e o relaxamento. Ela não vem da base (o GPR só
   * tem M, T, N e I): quem a cria é o quadro das Etapas, em
   * `horario-regra.js`. */
  const TURNO_NOME = { M: 'Manhã', J: 'Intermediário', T: 'Tarde',
                       N: 'Noite', I: 'Integral' };
  /* quantas aulas a faixa tem — na Etapa integral são 5, 2 e 4, e desenhar
   * todas as faixas com o tamanho da MAIOR punha horário inexistente na
   * folha. Matriz antiga, sem faixa de tamanho próprio, cai no PD. */
  /* ⚠️ A MATRIZ CHEGA DO WORKER COMO DADO, sem função nenhuma: ela atravessa
   * por cópia estruturada, e `slotsDoTurno`/`posicoesDoTurno` ficam do outro
   * lado. O tamanho de cada faixa vem em `posicoesPorTurno`, e o que a tela
   * precisa dele ela calcula com a aritmética do slot
   * (`período × PD + posição`). 🚫 Não chame método da matriz aqui — foi o
   * que quebrou a geração inteira, e só o ensaio da TELA pegou, porque as
   * ferramentas de `tools/` têm a matriz de verdade. */
  const posDaFaixa = (m, tn) => (m.posicoesPorTurno && m.posicoesPorTurno[tn])
    || m.posicoesPorDia;
  /* um booleano por slot: a posição existe naquela faixa? */
  function slotsReais(m) {
    const out = new Array(m.slots).fill(false), nd = m.nDias || m.dias.length;
    m.turnos.forEach((tn, t) => {
      const np = posDaFaixa(m, tn);
      for (let d = 0; d < nd; d++) for (let i = 0; i < np; i++)
        out[(t * nd + d) * m.posicoesPorDia + i] = true;
    });
    return out;
  }

  /* ⚠️ O nome vem em CAIXA ALTA da base e ocupa mais espaço do que precisa.
   * Na célula vai o nome CURTO (primeiro nome + um sobrenome), e o completo
   * fica no balão — 🚫 não corte com reticências: nome cortado no papel não
   * tem balão nenhum para consultar. */
  function nomeLegivel(n) {
    const peq = new Set(['de', 'da', 'do', 'das', 'dos', 'e']);
    return String(n || '').toLowerCase().split(/\s+/).filter(Boolean)
      .map(p => peq.has(p) ? p : p.charAt(0).toUpperCase() + p.slice(1)).join(' ');
  }
  function nomeCurto(n) {
    const p = nomeLegivel(n).split(' ').filter(x => x && !['de','da','do','das','dos','e'].includes(x));
    if (p.length <= 2) return p.join(' ');
    return p[0] + ' ' + p[p.length - 1];
  }
  /* "LINGUA PORTUGUESA" numa célula de 2 cm não cabe; a lista cobre o que a
   * base traz hoje, e o que não estiver nela sai por extenso — nunca some. */
  const DISC_CURTA = {
    'Língua Portuguesa': 'Português', 'Lingua Portuguesa': 'Português',
    'Ciências Naturais': 'Ciências', 'Educação Física': 'Ed. Física',
    'Língua Inglesa': 'Inglês', 'Lingua Inglesa': 'Inglês',
    'Educação Financeira': 'Ed. Financeira',
    'Magistério I': 'Regência', 'Magistério II': 'Regência',
    'PRA — Recuperação': 'PRA', 'PPA — Alfabetizador': 'PPA',
    /* as três da Educação Infantil: o rótulo da base é o nome do projeto
       ("VIVENCIA - ALIMENTAÇÃO"), e na célula vale o que ele é */
    'Vivencia - Alimentação': 'Alimentação', 'Vivência - Alimentação': 'Alimentação',
    'Pratica Relaxamento': 'Relaxamento', 'Prática Relaxamento': 'Relaxamento',
    'Vivencia - Ser e Conviver': 'Ser e Conviver',
    'Vivência - Ser e Conviver': 'Ser e Conviver'
  };
  function discCurta(d) {
    const t = String(d || '');
    /* ⚠️ A base grafa parte das disciplinas em CAIXA ALTA e parte já
     * normalizada ("EDUCAÇÃO FINANCEIRA" ao lado de "PRA — Recuperação").
     * Sem igualar a caixa, o mapa de abreviação erra METADE dos casos e a
     * célula sai gritando. */
    const norm = (t === t.toUpperCase() && /[A-ZÀ-Ü]/.test(t)) ? nomeLegivel(t) : t;
    return DISC_CURTA[norm] || DISC_CURTA[t] || norm;
  }

  function motivoNaCelula(t, s) {
    for (const o of ED.onde) if (o.turma === t && o.slot === s) return o.motivo;
    return null;
  }
  /* ⚠️ o AVISO contra horário só sugerido para outra unidade: marca a célula
   * em âmbar, sem virar conflito (vem da MESMA auditoria, `avisos`) */
  function avisoNaCelula(t, s) {
    const l = (ATUAL && ATUAL.auditoria && ATUAL.auditoria.avisos) || [];
    for (const o of l) if (o.turma === t && o.slot === s) return o.motivo;
    return null;
  }

  function periodoDe(R, turno, diaIdx) {
    const m = R.matriz, i = m.turnos.indexOf(turno);
    return (i < 0 ? 0 : i) * m.nDias + diaIdx;
  }

  /* ⚠️ O rótulo diz o tamanho de CADA faixa quando elas diferem: "M+J+T · 5
   * aulas/dia" numa EMEI de Etapa integral seria falso nas três, e o papel é
   * o que a escola arquiva. Faixas do mesmo tamanho voltam ao rótulo curto. */
  function rotuloFaixas(m, porExtenso) {
    const nome = t => porExtenso ? (TURNO_NOME[t] || t) : t;
    const ps = m.turnos.map(t => posDaFaixa(m, t));
    if (ps.every(n => n === ps[0]))
      return m.turnos.map(nome).join(porExtenso ? ' e ' : ' + ') + ' · ' + ps[0] + ' aulas/dia';
    return m.turnos.map((t, i) => nome(t) + ' ' + ps[i]).join(' · ') + ' aulas/dia';
  }

  function cabecalhoDias(R) {
    let h = '<tr><th class="hg-pos"></th>';
    for (const d of R.matriz.dias) h += `<th>${esc(DIA_NOME[d] || d)}</th>`;
    return h + '</tr>';
  }

  /* uma banda = um turno; devolve '' quando o professor não tem nada nele */
  function bandaTurno(R, turno, celula, opc) {
    const m = R.matriz, nd = m.nDias;
    /* ⚠️ `opc.posicoes` é o dia da TURMA — a Etapa parcial de 25 aulas sai com
     * 5 linhas mesmo numa faixa de 6. Sem ele a tabela desenhava a faixa
     * inteira e a turma menor ficava com uma linha vazia. */
    const np = Math.min(posDaFaixa(m, turno),
                        (opc && opc.posicoes > 0) ? opc.posicoes : Infinity);
    let corpo = '', algo = false;
    for (let i = 0; i < np; i++) {
      let linha = `<tr><th class="hg-pos">${i + 1}ª</th>`;
      for (let d = 0; d < nd; d++) {
        const c = celula(periodoDe(R, turno, d), i);
        if (c.cheia) algo = true;
        linha += c.html;
      }
      corpo += linha + '</tr>';
      if (i === m.recreioApos - 1 && i < np - 1)
        corpo += `<tr class="hg-int"><td colspan="${nd + 1}">intervalo</td></tr>`;
    }
    if (!algo && opc && opc.soComAula) return '';
    /* ⚠️ A banda só existe quando há MAIS DE UM turno na tabela. A turma vive
     * num turno só e já o diz no cabeçalho: repetir "Manhã" ali dentro é
     * linha gasta numa folha que precisa caber em A4. */
    const rot = (m.turnos.length > 1 && !(opc && opc.semBanda))
      ? `<tr class="hg-turno"><th colspan="${nd + 1}">${esc(TURNO_NOME[turno] || turno)}</th></tr>` : '';
    return rot + corpo;
  }

  /* a célula de UMA aula da turma, pelo horário (slot). ⚠️ Usada pela grade
   * da turma E pelo quadro por dia: a mesma célula, com os mesmos dados de
   * turma e slot, é o que deixa a edição à mão valer igual nas duas. */
  function celulaTurma(R, ti, s) {
    const m = R.matriz;
    /* a 6ª aula de terça e quinta da turma de PEB I de 28 (ver `porDia`):
     * não é horário vago, é horário que não existe — sem dados de turma e
     * slot, para não receber aula arrastada */
    if (!existeNaTurma(R, ti, s)) return { cheia: false,
      html: '<td class="hg-semaula" title="sem aula neste dia: a turma sai mais cedo"></td>' };
    const a = R.grade[ti * m.slots + s];
    /* o horário vago também recebe: arrastar para ele é TIRAR a aula do
     * lugar antigo, que é o gesto que a SME descreveu */
    if (a < 0) return { cheia: false, html: `<td class="hg-vazio`
      + (ED.sel && ED.sel.t === ti && ED.sel.s === s ? ' hg-sel' : '')
      + (ED.fixos.has(kFixo(ti, s)) ? ' hg-fixo' : '')
      + `" data-t="${ti}" data-s="${s}" draggable="true"></td>` };
    const au = R.aulas[a], pi = R.aulaProf[a], sem = pi < 0;
    const quem = sem ? 'a atribuir' : nomeCurto(R.professores[pi].nome);
    const tit = sem ? 'aula sem professor na base'
      : nomeLegivel(R.professores[pi].nome) + ' · ' + au.disciplina;
    /* ⚠️ A célula carrega turma e slot: é por eles que a edição manual
     * move a aula, e é por eles que a auditoria aponta o conflito. */
    const cls = ['hg-aula'];
    if (sem) cls.push('hg-sem');
    if (ED.fixos.has(kFixo(ti, s))) cls.push('hg-fixo');
    const motC = motivoNaCelula(ti, s);
    const motA = motC ? null : avisoNaCelula(ti, s);
    const mot = motC || motA;
    if (motC) cls.push('hg-conflito');
    if (motA) cls.push('hg-aviso');
    if (ED.sel && ED.sel.t === ti && ED.sel.s === s) cls.push('hg-sel');
    return { cheia: true, html:
      `<td class="${cls.join(' ')}"${sem ? '' : ` style="--h:${corProf(pi)}"`}`
      + ` data-t="${ti}" data-s="${s}" draggable="true"`
      + ` title="${esc(mot ? mot + ' — ' + tit : tit)}"><b>${esc(discCurta(au.disciplina))}</b>`
      + `<span>${esc(quem)}</span></td>` };
  }

  function tabelaTurma(R, ti) {
    const t = R.turmas[ti], m = R.matriz;
    const turno = t.turno || m.turnos[0];
    const celula = (per, i) => celulaTurma(R, ti, per * m.posicoesPorDia + i);
    return `<section class="hg"><header class="hg-cab" data-uni="${esc(UNI_PAPEL)}">`
      + `<h3>${esc(t.id)}</h3>`
      + botaoFixarTudo(horariosDaTurma(ti), `data-fixa-turma="${ti}"`, 'Fixar a turma toda', 'Soltar a turma')
      + `<span class="hg-sub">`
      + `${t.infantil ? 'educação infantil'
            : t.segmento === 'F1' ? 'anos iniciais' : 'anos finais'} · `
      + `${esc((TURNO_NOME[turno] || turno).toLowerCase())}</span></header>`
      + `<table class="hg-t">${cabecalhoDias(R)}`
      + bandaTurno(R, turno, celula, { semBanda: true, posicoes: t.posicoes })
      + '</table></section>';
  }

  /* ═══ O QUADRO POR DIA (pedido de uma gestora, 2026-12-14) ═══
   * "visualização por dia da semana e turma": o quadro geral do turno, como a
   * escola já monta na planilha — os dias nas LINHAS (cada dia com as aulas
   * dele), as turmas nas COLUNAS. É a folha da sala dos professores e da
   * coordenação: de relance, quem está em que sala a cada aula do dia.
   * ⚠️ A célula é a MESMA da grade da turma (`celulaTurma`), com turma e
   * slot: trocar, fixar, conflito e aviso valem aqui sem uma linha a mais.
   * 🚫 Não monte outra célula: as duas vistas mostrariam a mesma aula de
   * dois jeitos.
   * ⚠️ Um quadro por TURNO: turmas de turnos diferentes não dividem a linha
   * da "1ª aula", que é outro horário. */
  function quadroTurno(R, tn) {
    const m = R.matriz, nd = m.nDias;
    const tis = R.turmas.map((t, i) => i)
      .filter(i => (R.turmas[i].turno || m.turnos[0]) === tn)
      .sort((a, b) => String(R.turmas[a].id).localeCompare(String(R.turmas[b].id), 'pt-BR'));
    if (!tis.length) return '';
    const np = posDaFaixa(m, tn);
    const comInt = m.recreioApos >= 1 && m.recreioApos < np;
    let h = `<section class="hg hg-quadro"><header class="hg-cab" data-uni="${esc(UNI_PAPEL)}">`
      + `<h3>Horário · ${esc(TURNO_NOME[tn] || tn)}</h3>`
      + `<span class="hg-sub">${tis.length} turma${tis.length > 1 ? 's' : ''} · dias nas linhas, turmas nas colunas</span>`
      + `</header><div class="hq-rola"><table class="hg-t hq-t" style="min-width:${(4.4 + tis.length * 6).toFixed(1)}rem">`
      + '<colgroup><col class="hq-c-dia"><col class="hq-c-pos">'
      + tis.map(() => '<col>').join('') + '</colgroup>'
      + '<thead><tr><th class="hq-dia"></th><th class="hg-pos">Aula</th>'
      + tis.map(ti => `<th>${esc(R.turmas[ti].id)}</th>`).join('') + '</tr></thead>';
    for (let d = 0; d < nd; d++) {
      const per = periodoDe(R, tn, d);
      h += '<tbody class="hq-bloco">';
      for (let i = 0; i < np; i++) {
        h += '<tr>';
        if (i === 0) h += `<th class="hq-dia" rowspan="${np + (comInt ? 1 : 0)}">`
          + `<span>${esc(DIA_NOME[m.dias[d]] || m.dias[d])}</span></th>`;
        h += `<th class="hg-pos">${i + 1}ª</th>`;
        for (const ti of tis) h += celulaTurma(R, ti, per * m.posicoesPorDia + i).html;
        h += '</tr>';
        if (comInt && i === m.recreioApos - 1)
          h += `<tr class="hg-int"><td colspan="${tis.length + 1}">intervalo</td></tr>`;
      }
      h += '</tbody>';
    }
    return h + '</table></div></section>';
  }

  function tabelaProf(R, pi) {
    const p = R.professores[pi], m = R.matriz;
    if (!p.carga) return '';
    /* janelas: por PERÍODO (dia × turno) — o almoço não é janela */
    let janelas = 0;
    for (let d = 0; d < m.periodos; d++) {
      let pr = -1, ul = -1, n = 0;
      for (let i = 0; i < m.posicoesPorDia; i++)
        if (R.ocupProf[pi * m.slots + d * m.posicoesPorDia + i] > 0) { if (pr < 0) pr = i; ul = i; n++; }
      if (n > 1) janelas += ul - pr + 1 - n;
    }
    const ondeEstou = (per, i) => {
      const s = per * m.posicoesPorDia + i;
      for (let t = 0; t < R.turmas.length; t++) {
        const a = R.grade[t * m.slots + s];
        if (a >= 0 && R.aulaProf[a] === pi) return { ti: t, turma: R.turmas[t].id, disc: R.aulas[a].disciplina };
      }
      return null;
    };
    /* ⚠️ A disciplina só aparece na célula quando o professor dá MAIS DE UMA
     * nesta escola: repetir "Regência" trinta vezes só gasta tinta. */
    const discs = new Set();
    for (let d = 0; d < m.periodos; d++) for (let i = 0; i < m.posicoesPorDia; i++) {
      const o = ondeEstou(d, i); if (o) discs.add(o.disc);
    }
    const mostraDisc = discs.size > 1;
    /* ⚠️ Onde ele está em OUTRA unidade que confirmou o horário: aparece com
     * o nome dela, que é o que o gestor desta escola precisa ver ("ele já
     * está lá nesse horário") — pedido da SME em 2026-12-04. Só o nome: a
     * turma e a disciplina de lá não são desta escola. */
    const ext = extMapa(m)[p.id];
    const sug = sugMapa(m)[p.id];
    const dsl = deslMapa(m)[p.id];
    let nExt = 0;
    /* ⚠️ Cada célula carrega o professor e o slot (e, se há aula, a turma):
     * é por eles que a edição pelo lado do professor move a aula. */
    const marcas = (ti, s, base) => {
      const c = [base];
      if (ti != null && ED.fixos.has(kFixo(ti, s))) c.push('hg-fixo');
      if (ti != null && motivoNaCelula(ti, s)) c.push('hg-conflito');
      else if (ti != null && avisoNaCelula(ti, s)) c.push('hg-aviso');
      if (ED.sel && ED.sel.p === pi && ED.sel.t === ti && ED.sel.s === s) c.push('hg-sel');
      /* os horários vagos DELE em que a aula selecionada pode cair */
      if (ED.sel && ED.sel.p === pi && ti == null && slotDaTurma(ED.sel.t, s)) c.push('hg-pode');
      /* no modo disponibilidade, o nível marcado aparece na célula */
      if (ED.modo === 'disp' && DISP[p.id] && DISP[p.id][s] && DISP[p.id][s] !== 'livre')
        c.push('hg-d-' + DISP[p.id][s]);
      return c.join(' ');
    };
    const rotDisp = s => (ED.modo === 'disp' && DISP[p.id] && DISP[p.id][s] && DISP[p.id][s] !== 'livre')
      ? `<i class="hg-dtag">${DISP[p.id][s] === 'proibido' ? 'não pode' : 'prefere não'}</i>` : '';
    const dados = (ti, s) => ` data-p="${pi}" data-s="${s}"` + (ti != null ? ` data-t="${ti}" draggable="true"` : '');
    const celula = (per, i) => {
      const o = ondeEstou(per, i);
      const s = per * m.posicoesPorDia + i;
      if (!o && ext && ext.has(s)) {
        nExt++;
        const u = ext.get(s);
        return { cheia: true, html: `<td class="${marcas(null, s, 'hg-fora')}"${dados(null, s)} `
          + `title="${esc('aula na unidade ' + uniOficial(u))}"><span>${esc(uniCurta(u))}</span></td>` };
      }
      /* ⚠️ vago aqui e SUGERIDO para outra unidade: o nome aparece fraco, para
       * quem mexe na grade saber que ali a rodada o pôs noutra escola */
      if (!o && sug && sug.has(s)) {
        const u = sug.get(s);
        return { cheia: false, html: `<td class="${marcas(null, s, 'hg-livre hg-sug')}"${dados(null, s)} `
          + `title="${esc('sugerido para a unidade ' + uniOficial(u) + ' (ainda não confirmado)')}">`
          + `<span>${esc(uniCurta(u))}</span>${rotDisp(s)}</td>` };
      }
      /* ⚠️ vago aqui e reservado para o DESLOCAMENTO até outra unidade (a
       * aula de trânsito, ou o horário entre duas aulas dela): aparece
       * escrito, para quem mexe na grade saber por que não pode cair ali */
      if (!o && dsl && dsl.has(s)) {
        const x = dsl.get(s);
        return { cheia: false, html: `<td class="${marcas(null, s, 'hg-livre hg-transito' + (x.duro ? '' : ' hg-sug'))}"${dados(null, s)} `
          + `title="${esc(rotDesl(x))}"><span>${x.tipo === 'transito' ? 'trânsito' : 'volta'}</span>${rotDisp(s)}</td>` };
      }
      if (!o) return { cheia: false, html: `<td class="${marcas(null, s, 'hg-livre')}"${dados(null, s)}>${rotDisp(s)}</td>` };
      /* ⚠️ aula AQUI no horário em que ele está LÁ: as duas coisas na célula */
      if (ext && ext.has(s)) {
        const u = ext.get(s);
        return { cheia: true, html: `<td class="${marcas(o.ti, s, 'hg-ocup hg-choque')}"${dados(o.ti, s)} `
          + `title="${esc('choque: ' + o.disc + ' aqui e aula na unidade ' + uniOficial(u)
          + ' no mesmo horário')}"><b>${esc(o.turma)}</b><span>× ${esc(uniCurta(u))}</span></td>` };
      }
      const mot = motivoNaCelula(o.ti, s) || avisoNaCelula(o.ti, s);
      return { cheia: true, html: `<td class="${marcas(o.ti, s, 'hg-ocup')}"${dados(o.ti, s)} `
        + `title="${esc(mot ? mot + ' — ' + o.disc : o.disc)}"><b>${esc(o.turma)}</b>`
        + (mostraDisc ? `<span>${esc(discCurta(o.disc))}</span>` : '') + rotDisp(s) + '</td>' };
    };
    let corpo = '';
    const turnosComAula = [];
    for (const tn of m.turnos) {
      const b = bandaTurno(R, tn, celula, { soComAula: true });
      if (b) { corpo += b; turnosComAula.push(tn); }
    }
    const onde = m.turnos.length > 1 && turnosComAula.length === 1
      ? ' · só ' + (TURNO_NOME[turnosComAula[0]] || '').toLowerCase() : '';
    return `<section class="hg hg-prof" style="--h:${corProf(pi)}">`
      + `<header class="hg-cab" data-uni="${esc(UNI_PAPEL)}">`
      + `<h3><b class="hg-dot"></b>${esc(nomeLegivel(p.nome))}</h3>`
      + botaoFixarTudo(horariosDoProf(pi), `data-fixa-prof="${pi}"`, 'Fixar as aulas dele', 'Soltar as aulas dele')
      + (ED.modo === 'disp' ? ` <button type="button" class="hg-fixtudo nao-imprime" data-exporta-prof="${pi}" `
        + 'title="a grade de hoje vira a disponibilidade dele: os horários das aulas ficam livres e os vagos, não pode">'
        + '<i class="bi bi-box-arrow-up"></i> Exportar para a disponibilidade</button>' : '')
      + `<span class="hg-sub">`
      + `${p.carga} h/a${onde}`
      + (nExt ? ` · ${nExt} em outra unidade` : '')
      + (p.ehRegente ? ' · regente de ' + esc(p.turmaFixa || '') : '')
      + (janelas ? ` · <b class="hg-ruim">${janelas} janela${janelas > 1 ? 's' : ''}</b>`
                 : ' · sem janela')
      + `</span></header><table class="hg-t">${cabecalhoDias(R)}${corpo}</table></section>`;
  }

  function linhaAud(rot, v, soAviso) {
    const cls = v === 0 ? 'bom' : (soAviso ? 'med' : 'ruim');
    return `<tr><th>${esc(rot)}</th><td class="${cls}">${v}</td></tr>`;
  }

  function desenhar(R, uni) {
    UNI_PAPEL = uni;
    ATUAL = R;
    ED.uni = uni;
    ED.onde = (R.auditoria && R.auditoria.onde) || [];
    ED.sel = null;
    /* ⚠️ `desenhar` mostra a grade QUE RECEBEU, e mais nenhuma. Até
     * 2026-12-04 ele relia a grade guardada no navegador e a punha por cima —
     * o que, depois de "Reacomodar o resto", desenhava a grade de ANTES do
     * solver com a conferência do solver ao lado: o choque continuava na tela
     * e nenhuma célula acendia. Quem retoma o guardado é `retomarGuardada`,
     * que já entrega aqui o pacote com ele. */
    const au = R.auditoria, m = R.matriz;
    const kpi = (r, v, l, c) => `<div class="hr-kpi" style="--c:${c}"><div class="r">${r}</div>`
      + `<div class="v">${v}</div><div class="l">${l}</div></div>`;
    let h = `<div class="hr-card"><h2>${esc(uni)}</h2><div class="hr-kpis">`
      + kpi('Turmas', R.turmas.length, rotuloFaixas(m), '#0e7490')
      + kpi('Professores', R.professores.filter(p => p.carga).length, 'com aula nesta escola', '#4338ca')
      + kpi('Janelas', au.janelas, 'na semana, somando todos', au.janelas ? '#a16207' : '#15803d')
      /* ⚠️ A ida a mais vem SEMPRE com o mínimo ao lado: "41 idas a mais"
       * sozinho não diz se é muito, e o mínimo é o que a carga exige. */
      + kpi('Idas a mais', au.idasExtra, `${au.idas} idas, ${au.idasMinimas} exigidas pela carga`,
            au.idasExtra ? '#a16207' : '#15803d')
      + kpi('Idas de 1 aula', au.idasDe1Aula, 'veio para uma aula só',
            au.idasDe1Aula ? '#b45309' : '#15803d')
      + kpi('A atribuir', au.semProf, 'aulas sem professor na base', au.semProf ? '#b45309' : '#15803d')
      + '</div></div>';
    /* o choque com outra unidade logo abaixo dos números, por extenso */
    /* os dois blocos são redesenhados juntos a cada conferência (edição à mão) */
    h += '<div id="blocosExternos">' + blocoChoques(R) + blocoAvisosSugestao(R) + '</div>';

    h += '<div class="hr-card"><h2>Conferência da grade pronta</h2>'
      + '<p class="text-muted" style="font-size:.82rem">Recontada na grade, não é o custo da busca. '
      + '<b>Ida</b> é um meio-período em que o professor vem à escola: manhã e tarde '
      + 'do mesmo dia são duas idas.</p>'
      + '<table class="hr-aud">'
      + linhaAud('professor em duas turmas ao mesmo tempo', au.conflitos, false)
      + linhaAud('fora da disponibilidade marcada', dispSoDe(au), false)
      /* ⚠️ À parte, porque a ação é outra: a disponibilidade se solta aqui; a
       * aula em outra unidade, só lá (ou tirando o professor deste horário) */
      + linhaAud('em horário de aula em outra unidade', au.emOutraEscola || 0, false)
      /* ⚠️ o DESLOCAMENTO entre unidades (2026-12-05): uma aula vaga (ou o
       * recreio, ou o almoço) entre escolas, e nada de ir e voltar no dia */
      + (temFora() ? linhaAud('sem aula de trânsito até outra unidade', au.emTransito || 0, false)
          + linhaAud('vai e volta entre unidades no mesmo dia', (au.voltaOutra || 0) + (au.vaiEVolta || 0), false) : '')
      /* aviso, não erro: a sugestão de outra unidade é "prefere não" */
      + (OCUP_SUG.length ? linhaAud('em horário sugerido para outra unidade', au.emSugestaoOutra || 0, true)
          + linhaAud('deslocamento contra horário sugerido', au.deslocSugestao || 0, true) : '')
      + linhaAud('três aulas seguidas indevidas', au.triplaIndevida, false)
      + linhaAud('mais de 2 da mesma disciplina no dia', au.tresNoDia, false)
      + linhaAud('disciplina picada no dia', au.picadas, true)
      + linhaAud('janelas de professor', au.janelas, true)
      + `<tr><th>maior janela</th><td>${au.maiorJanela}</td></tr>`
      + linhaAud('idas para uma aula só', au.idasDe1Aula, true)
      + linhaAud('idas abaixo do mínimo de aulas', au.idasCurtas || 0, true)
      + linhaAud('idas além do que a carga exige', au.idasExtra, true)
      + `<tr><th>idas na semana · mínimo pela carga</th>`
      + `<td>${au.idas} · ${au.idasMinimas}</td></tr>`
      + `<tr><th>dias de trabalho · de 1 aula · de 2</th>`
      + `<td>${au.diasTrab} · ${au.diasDe1} · ${au.diasDe2}</td></tr>`
      + '</table></div>';

    const abas = [];
    for (const tn of m.turnos) abas.push({ id: 'turno-' + tn, rot: 'Turmas · ' + tn });
    abas.push({ id: 'quadro', rot: 'Quadro por dia' });
    abas.push({ id: 'profs', rot: 'Professores' });
    h += '<div class="hr-card"><div class="hr-abas nao-imprime">'
      + abas.map((a, i) => `<button class="hr-aba${i ? '' : ' on'}" data-aba="${a.id}">${esc(a.rot)}</button>`).join('')
      + '<button class="hr-aba" id="btnImprimir"><i class="bi bi-printer"></i> Imprimir</button>'
      + '<button class="hr-aba" id="btnXlsx"><i class="bi bi-file-earmark-excel"></i> Exportar Excel</button>'
      + '</div>'
      + '<p class="hg-ajuda nao-imprime">Clique numa aula e depois no horário de '
      + 'destino para trocar — ou arraste o cartão. Vale nas grades de <b>turma</b> e '
      + 'de <b>professor</b>: na do professor, a aula vai para o horário vago dele (o '
      + 'que a turma tinha ali vem para o lugar antigo), ou troca de horário com outra '
      + 'aula dele. A troca é livre: o que ficar '
      + 'em conflito é <b>marcado</b>, nunca recusado. O que você mover fica '
      + '<b>fixado</b>, e o botão <b>Reacomodar o resto</b> chama o programa de '
      + 'novo sem desfazer os seus ajustes. Os ajustes ficam <b>neste '
      + 'navegador</b>.</p>'
      + '<div class="hg-modo nao-imprime" id="edModo">O clique na grade: '
      + `<button type="button" class="hr-aba${ED.modo === 'fixar' ? '' : ' on'}" data-modo="trocar">`
      + '<i class="bi bi-arrow-left-right"></i> Troca aulas de lugar</button>'
      + `<button type="button" class="hr-aba${ED.modo === 'fixar' ? ' on' : ''}" data-modo="fixar">`
      + '<i class="bi bi-lock"></i> Fixa / solta o horário</button>'
      + `<button type="button" class="hr-aba${ED.modo === 'disp' ? ' on' : ''}" data-modo="disp">`
      + '<i class="bi bi-calendar2-x"></i> Marca a disponibilidade</button>'
      + '<span class="hg-modo-dica">' + dicaModo() + '</span></div>'
      + '<div id="edBarra" class="hg-edbarra nao-imprime" hidden></div>'
      + '<div id="paineis"></div></div>';

    $('#saida').innerHTML = h;

    let paineis = {};
    function montarPaineis() {
    paineis = {};
    for (const tn of m.turnos) {
      /* ⚠️ Ordem ALFABÉTICA da turma, não a da base: é assim que a escola
       * procura a própria grade no papel. */
      const tis = R.turmas.map((t, i) => i)
        .filter(i => (R.turmas[i].turno || m.turnos[0]) === tn)
        .sort((a, b) => String(R.turmas[a].id).localeCompare(String(R.turmas[b].id), 'pt-BR'));
      paineis['turno-' + tn] =
        `<h3 class="hg-secao">Grades por turma · ${esc(TURNO_NOME[tn] || tn)}</h3>`
        + `<div class="hr-grades">${tis.map(i => tabelaTurma(R, i)).join('')}</div>`;
    }
    paineis.quadro = m.turnos.map(tn => {
      const q = quadroTurno(R, tn);
      return q ? `<h3 class="hg-secao">Quadro por dia · ${esc(TURNO_NOME[tn] || tn)}</h3>${q}` : '';
    }).join('');
    /* ⚠️ Os professores saem em ordem de NOME, não por carga: no papel a
     * pessoa procura o próprio nome, e "quem tem mais aulas" não ajuda
     * ninguém a achar. */
    const ordem = R.professores.map((p, i) => i).filter(i => R.professores[i].carga)
      .sort((a, b) => nomeLegivel(R.professores[a].nome)
        .localeCompare(nomeLegivel(R.professores[b].nome), 'pt-BR'));
    paineis.profs = '<h3 class="hg-secao">Grades por professor</h3>'
      + `<div class="hr-grades hr-uma">${ordem.map(i => tabelaProf(R, i)).join('')}</div>`;
    }
    montarPaineis();

    let abaAberta = null;
    function mostrar(id) {
      abaAberta = id;
      $('#paineis').innerHTML = paineis[id] || '';
      document.querySelectorAll('.hr-aba[data-aba]').forEach(b =>
        b.classList.toggle('on', b.dataset.aba === id));
      ligarEdicao();
    }
    /* ⚠️ Remontar MANTÉM a aba aberta: redesenhar a grade depois de uma troca
     * e cair de volta na primeira aba faria a pessoa perder o lugar a cada
     * cartão movido. */
    edPaineis = () => { montarPaineis(); if (abaAberta) mostrar(abaAberta); };

    /* ── clique e arrastar, na grade de TURMA ── */
    function ligarEdicao() {
      $('#paineis').querySelectorAll('[data-fixa-turma]').forEach(b => b.addEventListener('click',
        () => edFixarVarios(horariosDaTurma(+b.dataset.fixaTurma))));
      $('#paineis').querySelectorAll('[data-fixa-prof]').forEach(b => b.addEventListener('click',
        () => edFixarVarios(horariosDoProf(+b.dataset.fixaProf))));
      $('#paineis').querySelectorAll('[data-exporta-prof]').forEach(b => b.addEventListener('click',
        () => dispExportarDoProf(+b.dataset.exportaProf)));
      $('#paineis').classList.toggle('modo-fixar', ED.modo === 'fixar');
      $('#paineis').classList.toggle('modo-disp', ED.modo === 'disp');
      /* nos modos fixar e disponibilidade não se arrasta: nada muda de lugar */
      if (ED.modo === 'fixar' || ED.modo === 'disp') $('#paineis').querySelectorAll('td[draggable]').forEach(td => td.draggable = false);
      /* ── e na grade de PROFESSOR (ver `edMoverDoProf`) ── */
      $('#paineis').querySelectorAll('td[data-p]').forEach(td => {
        const p = +td.dataset.p, s = +td.dataset.s;
        const t = td.dataset.t != null ? +td.dataset.t : null;
        td.addEventListener('click', () => edCliqueProf(p, t, s));
        if (t != null) td.addEventListener('dragstart', ev => {
          ED.sel = { t, s, p };
          try { ev.dataTransfer.setData('text/plain', p + ':' + t + ':' + s); } catch (e) {}
          ev.dataTransfer.effectAllowed = 'move';
        });
        td.addEventListener('dragover', ev => {
          if (ED.sel && ED.sel.p === p) { ev.preventDefault(); td.classList.add('hg-alvo'); }
        });
        td.addEventListener('dragleave', () => td.classList.remove('hg-alvo'));
        td.addEventListener('drop', ev => {
          ev.preventDefault(); td.classList.remove('hg-alvo');
          if (ED.sel && ED.sel.p === p && !(ED.sel.t === t && ED.sel.s === s)) edMoverDoProf(ED.sel, t, s);
        });
      });
      const alvos = $('#paineis').querySelectorAll('td[data-t]:not([data-p])');
      alvos.forEach(td => {
        const t = +td.dataset.t, s = +td.dataset.s;
        td.addEventListener('click', () => edClique(t, s));
        td.addEventListener('dragstart', ev => {
          ED.sel = { t, s };
          try { ev.dataTransfer.setData('text/plain', t + ':' + s); } catch (e) {}
          ev.dataTransfer.effectAllowed = 'move';
        });
        td.addEventListener('dragover', ev => {
          /* só aceita soltar dentro da MESMA turma */
          if (ED.sel && ED.sel.t === t) { ev.preventDefault(); td.classList.add('hg-alvo'); }
        });
        td.addEventListener('dragleave', () => td.classList.remove('hg-alvo'));
        td.addEventListener('drop', ev => {
          ev.preventDefault(); td.classList.remove('hg-alvo');
          if (ED.sel && ED.sel.t === t) edTrocar(t, ED.sel.s, s);
        });
      });
    }
    document.querySelectorAll('.hr-aba[data-aba]').forEach(b =>
      b.addEventListener('click', () => mostrar(b.dataset.aba)));
    /* o interruptor do clique: trocar × fixar (ver `edAlternarFixo`) */
    document.querySelectorAll('#edModo [data-modo]').forEach(b => b.addEventListener('click', () => {
      ED.modo = b.dataset.modo; ED.sel = null;
      document.querySelectorAll('#edModo [data-modo]').forEach(x =>
        x.classList.toggle('on', x.dataset.modo === ED.modo));
      $('#edModo .hg-modo-dica').innerHTML = dicaModo();
      edRedesenhar();
    }));
    /* ⚠️ No papel não há filtro na tela para conferir o recorte: a folha que
     * não diz de que unidade e de quando ela é não serve para nada — e pior,
     * serve para a escola errada. É a mesma lição do relatório das abas de
     * bimestre. */
    $('#saida').insertAdjacentHTML('afterbegin',
      `<div class="hg-folha so-imprime"><b>${esc(uni)}</b> · Grade de horário de ${anoDaTela()} · `
      + rotuloFaixas(m, true)
      + `<span>gerada em ${new Date().toLocaleDateString('pt-BR')}</span></div>`);

    $('#btnImprimir').addEventListener('click', () => {
      /* ⚠️ Na impressão as abas somem, então o papel sai com TUDO: a grade de
       * cada turma e a de cada professor. Imprimir só a aba aberta faria a
       * escola descobrir isso depois de arquivar a folha. */
      $('#paineis').innerHTML = Object.values(paineis).join('');
      window.print();
      mostrar(abas[0].id);
    });
    $('#btnXlsx').addEventListener('click', () => exportarXlsx(ATUAL || R, uni));
    mostrar(abas[0].id);
    edBarra();
  }

  /* ═══════════════ EXPORTAR EXCEL (pedido da SME em 2026-12-14) ═══════════════
   *
   * "Se a escola precisar imprimir para os seus professores, ela consegue."
   * Duas abas, Turmas e Professores, uma grade por página impressa (quebra de
   * página entre elas): é a folha que vai para a mão de cada professor, ou
   * para a porta da sala. A4 paisagem, ajustada à largura.
   *
   * ⚠️ Sai da GRADE VIVA (`ATUAL`), a mesma que está na tela — com as trocas
   * feitas à mão. Arquivo que discorda da tela de onde saiu é pior que não ter
   * botão (a lição dos dois botões de Excel da Planejamento).
   * ⚠️ A célula usa as MESMAS regras da tela: nome curto do professor,
   * disciplina abreviada, a disciplina só na grade do professor que dá mais de
   * uma, "a atribuir" para a aula de saldo, a aula CONFIRMADA em outra unidade
   * com o nome dela. 🚫 A sugestão de outra unidade não vai ao papel: ela ainda
   * não é fato, e o papel do professor não pode prometer o que não aconteceu.
   * ⚠️ Nada de código de professor, de conflito ou de disponibilidade: é a
   * folha que vai para a escola, não a conferência. */
  function xlsxDados(R) {
    const m = R.matriz, nd = m.nDias;
    const turmas = [], profs = [];
    const linhasDe = (turnos, celula, posDe, semBanda) => {
      const out = [];
      for (const tn of turnos) {
        const np = posDe(tn), linhas = [];
        let algo = false;
        for (let i = 0; i < np; i++) {
          const cels = [];
          for (let d = 0; d < nd; d++) {
            const c = celula(periodoDe(R, tn, d), i);
            if (c && c.texto) algo = true;
            cels.push(c);
          }
          linhas.push({ pos: (i + 1) + 'ª', cels });
          if (i === m.recreioApos - 1 && i < np - 1) linhas.push({ intervalo: true });
        }
        if (!algo && !semBanda) continue;
        out.push({ turno: TURNO_NOME[tn] || tn, linhas, banda: !semBanda && m.turnos.length > 1 });
      }
      return out;
    };
    const tis = R.turmas.map((t, i) => i).sort((a, b) => {
      const ta = m.turnos.indexOf(R.turmas[a].turno || m.turnos[0]),
            tb = m.turnos.indexOf(R.turmas[b].turno || m.turnos[0]);
      return (ta - tb) || String(R.turmas[a].id).localeCompare(String(R.turmas[b].id), 'pt-BR');
    });
    /* a célula de uma aula da turma no papel — a MESMA para a folha da
     * turma e para o quadro por dia */
    const celTurma = (ti, s) => {
      if (!existeNaTurma(R, ti, s)) return { semAula: true };
      const a = R.grade[ti * m.slots + s];
      if (a < 0) return { texto: '' };
      const pi = R.aulaProf[a];
      return { texto: discCurta(R.aulas[a].disciplina),
               sub: pi < 0 ? 'a atribuir' : nomeCurto(R.professores[pi].nome), sem: pi < 0 };
    };
    for (const ti of tis) {
      const t = R.turmas[ti], turno = t.turno || m.turnos[0];
      const celula = (per, i) => celTurma(ti, per * m.posicoesPorDia + i);
      const posDe = tn => Math.min(posDaFaixa(m, tn), t.posicoes > 0 ? t.posicoes : Infinity);
      turmas.push({ titulo: 'Turma ' + t.id,
        sub: (t.infantil ? 'Educação infantil' : t.segmento === 'F1' ? 'Anos iniciais' : 'Anos finais')
          + ' · ' + (TURNO_NOME[turno] || turno),
        blocos: linhasDe([turno], celula, posDe, true) });
    }
    const ordem = R.professores.map((p, i) => i).filter(i => R.professores[i].carga)
      .sort((a, b) => nomeLegivel(R.professores[a].nome).localeCompare(nomeLegivel(R.professores[b].nome), 'pt-BR'));
    for (const pi of ordem) {
      const p = R.professores[pi], ext = extMapa(m)[p.id];
      const onde = s => {
        for (let t = 0; t < R.turmas.length; t++) {
          const a = R.grade[t * m.slots + s];
          if (a >= 0 && R.aulaProf[a] === pi) return { turma: R.turmas[t].id, disc: R.aulas[a].disciplina };
        }
        return null;
      };
      const discs = new Set();
      for (let s = 0; s < m.slots; s++) { const o = onde(s); if (o) discs.add(o.disc); }
      const celula = (per, i) => {
        const s = per * m.posicoesPorDia + i, o = onde(s);
        if (o) return { texto: o.turma, sub: discs.size > 1 ? discCurta(o.disc) : '' };
        if (ext && ext.has(s)) return { texto: uniCurta(ext.get(s)), sub: 'outra unidade', fora: true };
        return { texto: '' };
      };
      profs.push({ titulo: nomeLegivel(p.nome),
        sub: p.carga + ' h/a nesta escola' + (p.ehRegente && p.turmaFixa ? ' · regente de ' + p.turmaFixa : ''),
        blocos: linhasDe(m.turnos, celula, tn => posDaFaixa(m, tn), false) });
    }
    /* o QUADRO POR DIA, um por turno: as mesmas células da grade da turma */
    const quadros = [];
    for (const tn of m.turnos) {
      const qts = tis.filter(ti => (R.turmas[ti].turno || m.turnos[0]) === tn);
      if (!qts.length) continue;
      const np = posDaFaixa(m, tn), dias = [];
      for (let d = 0; d < nd; d++) {
        const per = periodoDe(R, tn, d), linhas = [];
        for (let i = 0; i < np; i++) {
          linhas.push({ pos: (i + 1) + 'ª', cels: qts.map(ti => celTurma(ti, per * m.posicoesPorDia + i)) });
          if (i === m.recreioApos - 1 && i < np - 1) linhas.push({ intervalo: true });
        }
        dias.push({ dia: DIA_NOME[m.dias[d]] || m.dias[d], linhas });
      }
      quadros.push({ turno: TURNO_NOME[tn] || tn, turmas: qts.map(ti => R.turmas[ti].id), dias });
    }
    return { dias: m.dias.map(d => DIA_NOME[d] || d), turmas, profs, quadros };
  }

  async function exportarXlsx(R, uni) {
    if (!R) return;
    if (typeof ExcelJS === 'undefined') {
      alert('A biblioteca do Excel ainda não carregou. Confira a conexão e tente de novo em alguns segundos.');
      return;
    }
    const D = xlsxDados(R), ano = anoDaTela();
    const wb = new ExcelJS.Workbook();
    wb.creator = 'Grade de Horário';
    const borda = { style: 'thin', color: { argb: 'FFB8C4D2' } };
    const caixa = { top: borda, left: borda, bottom: borda, right: borda };
    const fundo = argb => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });
    const nc = D.dias.length + 1;
    function escreverCelula(c, x) {
      c.border = caixa;
      c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      if (x.semAula) { c.fill = fundo('FFE5E7EB'); return; }
      if (!x.texto) return;
      c.value = x.sub
        ? { richText: [{ text: x.texto, font: { bold: !x.fora, italic: !!x.fora } },
                       { text: '\n' + x.sub, font: { size: 9, italic: !!x.sem || !!x.fora,
                           color: { argb: x.sem ? 'FFB45309' : 'FF475569' } } }] }
        : x.texto;
      if (!x.sub) c.font = { bold: true };
      if (x.fora) c.fill = fundo('FFF1F5F9');
    }
    /* o QUADRO POR DIA: um bloco por turno, os dias nas linhas (o nome do dia
     * numa coluna mesclada, de pé), as turmas nas colunas; um turno por página */
    function folhaQuadro(nome, quadros) {
      const maxT = Math.max(1, ...quadros.map(q => q.turmas.length));
      const ws = wb.addWorksheet(nome, { pageSetup: { paperSize: 9, orientation: 'landscape',
        fitToPage: true, fitToWidth: 1, fitToHeight: 0,
        margins: { left: .3, right: .3, top: .4, bottom: .4, header: .2, footer: .2 } } });
      ws.columns = [{ width: 5 }, { width: 6 }].concat(Array.from({ length: maxT }, () => ({ width: 16 })));
      let r = 1;
      quadros.forEach((q, qi) => {
        const ncq = q.turmas.length + 2;
        ws.mergeCells(r, 1, r, ncq);
        const c1 = ws.getCell(r, 1);
        c1.value = { richText: [{ text: 'Horário · ' + q.turno, font: { bold: true, size: 14 } },
                                { text: `   ${uni} · ${ano}`, font: { size: 10, color: { argb: 'FF5B6B7F' } } }] };
        ws.getRow(r).height = 22;
        r++;
        const cab = ws.getRow(r);
        cab.values = ['', 'Aula'].concat(q.turmas);
        for (let k = 1; k <= ncq; k++) {
          const c = cab.getCell(k);
          c.font = { bold: true, color: { argb: 'FFFFFFFF' } };
          c.fill = fundo('FF0E7490'); c.border = caixa;
          c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
        }
        const cabRow = r;
        r++;
        for (const d of q.dias) {
          const ini = r;
          for (const l of d.linhas) {
            if (l.intervalo) {
              ws.mergeCells(r, 2, r, ncq);
              const c = ws.getCell(r, 2);
              c.value = 'intervalo'; c.font = { italic: true, size: 9, color: { argb: 'FF5B6B7F' } };
              c.alignment = { horizontal: 'center' }; c.fill = fundo('FFF1F5F9'); c.border = caixa;
              r++;
              continue;
            }
            const row = ws.getRow(r);
            row.height = 30;
            const cp = row.getCell(2);
            cp.value = l.pos; cp.font = { bold: true }; cp.border = caixa;
            cp.alignment = { horizontal: 'center', vertical: 'middle' };
            l.cels.forEach((x, k) => escreverCelula(row.getCell(k + 3), x));
            r++;
          }
          ws.mergeCells(ini, 1, r - 1, 1);
          const cd = ws.getCell(ini, 1);
          cd.value = d.dia; cd.font = { bold: true, color: { argb: 'FFFFFFFF' } };
          cd.fill = fundo('FF0E7490'); cd.border = caixa;
          cd.alignment = { horizontal: 'center', vertical: 'middle', textRotation: 90 };
        }
        /* o cabeçalho das turmas repete em cada página impressa do bloco */
        if (qi === 0) ws.pageSetup.printTitlesRow = `${cabRow}:${cabRow}`;
        if (qi < quadros.length - 1) { ws.getRow(r - 1).addPageBreak(); r++; }
      });
      if (!quadros.length) ws.getCell(1, 1).value = 'Nada a mostrar.';
      return ws;
    }
    function folha(nome, grades) {
      const ws = wb.addWorksheet(nome, { pageSetup: { paperSize: 9, orientation: 'landscape',
        fitToPage: true, fitToWidth: 1, fitToHeight: 0,
        margins: { left: .4, right: .4, top: .5, bottom: .5, header: .2, footer: .2 } } });
      ws.columns = [{ width: 7 }].concat(D.dias.map(() => ({ width: 26 })));
      let r = 1;
      grades.forEach((g, gi) => {
        ws.mergeCells(r, 1, r, nc);
        const c1 = ws.getCell(r, 1);
        c1.value = `${uni} · Grade de horário de ${ano}`;
        c1.font = { size: 9, color: { argb: 'FF5B6B7F' } };
        r++;
        ws.mergeCells(r, 1, r, nc);
        const c2 = ws.getCell(r, 1);
        c2.value = { richText: [{ text: g.titulo, font: { bold: true, size: 14 } },
                                { text: '   ' + g.sub, font: { size: 10, color: { argb: 'FF5B6B7F' } } }] };
        ws.getRow(r).height = 22;
        r++;
        const cab = ws.getRow(r);
        cab.values = [''].concat(D.dias);
        for (let k = 1; k <= nc; k++) {
          const c = cab.getCell(k);
          c.font = { bold: true, color: { argb: 'FFFFFFFF' } };
          c.fill = fundo('FF0E7490'); c.border = caixa;
          c.alignment = { horizontal: 'center', vertical: 'middle' };
        }
        r++;
        for (const b of g.blocos) {
          if (b.banda) {
            ws.mergeCells(r, 1, r, nc);
            const c = ws.getCell(r, 1);
            c.value = b.turno; c.font = { bold: true }; c.fill = fundo('FFE2E8F0'); c.border = caixa;
            r++;
          }
          for (const l of b.linhas) {
            if (l.intervalo) {
              ws.mergeCells(r, 1, r, nc);
              const c = ws.getCell(r, 1);
              c.value = 'intervalo'; c.font = { italic: true, size: 9, color: { argb: 'FF5B6B7F' } };
              c.alignment = { horizontal: 'center' }; c.fill = fundo('FFF1F5F9'); c.border = caixa;
              r++;
              continue;
            }
            const row = ws.getRow(r);
            row.height = 32;
            const cp = row.getCell(1);
            cp.value = l.pos; cp.font = { bold: true }; cp.border = caixa;
            cp.alignment = { horizontal: 'center', vertical: 'middle' };
            l.cels.forEach((x, k) => escreverCelula(row.getCell(k + 2), x));
            r++;
          }
        }
        /* uma grade por página: é a folha de cada professor (ou de cada sala) */
        if (gi < grades.length - 1) { ws.getRow(r - 1).addPageBreak(); r++; }
      });
      if (!grades.length) ws.getCell(1, 1).value = 'Nada a mostrar.';
      return ws;
    }
    folha('Turmas', D.turmas);
    folhaQuadro('Quadro por dia', D.quadros);
    folha('Professores', D.profs);
    const buf = await wb.xlsx.writeBuffer();
    const blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    const a = document.createElement('a');
    const base = String(uniOficial(uni)).split(',')[0];
    a.href = URL.createObjectURL(blob);
    a.download = `horario-${base.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase()}-${ano}.xlsx`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }

  /* ═══════════════ as VERSÕES da grade (desde 2026-12-12) ═══════════════
   *
   * Pedido da SME: "a direção apresenta um horário, os professores pedem
   * alteração, o gestor roda de novo. A escola grava o histórico — esse é o
   * primeiro horário, rodou de novo, põe o nome da nova versão —, e se quiser
   * restaurar a anterior, pode. E ao gerar, decide se grava ou não."
   *
   * ⚠️ VERSÃO NÃO É CONFIRMAÇÃO. Ela não ocupa a agenda de professor nenhum
   * nem aparece para as outras unidades; o que publica continua sendo
   * "Confirmar horário". Abrir uma versão põe a grade na TELA, e mais nada.
   * ⚠️ Mora no banco (`db/horario-versoes.sql`, tabela `horario_versoes`,
   * por unidade e ANO), para qualquer computador da escola ver o mesmo
   * histórico. Sem o script — ou num ano que o banco ainda não separa —, as
   * versões ficam NESTE navegador, e o painel DIZ isso.
   * ⚠️ A grade vai pelo SENTIDO da célula (`semDaGrade`), como a confirmada,
   * e os fixados como (turma, horário): o índice da aula muda a cada leitura
   * da base e a ordem das turmas também pode mudar.
   * ⚠️ Toda geração (Gerar grade, Outra possibilidade, Reacomodar o resto)
   * termina PERGUNTANDO se grava (`PENDENTE`). Descartar volta à grade de
   * antes de gerar — a de antes da PRIMEIRA geração não decidida, porque
   * "Outra possibilidade" três vezes seguidas ainda é a mesma dúvida. */
  const VER_CHAVE = 'mapa_horario_versoes_v1';
  const VER_MAX_LOCAL = 20;
  let VER = { onde: 'nada', lista: [], erro: '', motivo: '' };   // onde: nada | carregando | banco | local | erro
  let PENDENTE = null;     // { uni, antes: foto|null, pronta: bool }

  /* um resumo curto e determinístico da grade, para dizer "esta versão é a
   * que está na tela" sem baixar a grade de cada versão. Não é segurança. */
  function hashTexto(s) {
    let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
  }
  const chaveDaGrade = sem => hashTexto(chaveSem(sem));
  const chaveAtual = () => (ATUAL ? chaveDaGrade(semDaGrade(ATUAL)) : null);

  /* os fixados pelo SENTIDO (turma, horário) e de volta, pela turma de hoje */
  function fixosSem(R) {
    if (!R) return [];
    return [...ED.fixos].map(k => {
      const [t, s] = k.split(':').map(Number);
      return R.turmas[t] ? [String(R.turmas[t].id), s] : null;
    }).filter(Boolean);
  }
  function fixosDeSem(lista, R) {
    const idx = new Map(R.turmas.map((t, i) => [String(t.id), i]));
    const out = new Set();
    for (const [id, s] of (lista || [])) {
      const t = idx.get(String(id));
      if (t != null && s >= 0 && s < R.matriz.slots) out.add(kFixo(t, s));
    }
    return out;
  }
  function resumoDe(R) {
    const au = (R && R.auditoria) || {};
    return {
      problemas: (au.conflitos || 0) + dispSoDe(au) + (au.emOutraEscola || 0) + deslocDe(au)
        + (au.triplaIndevida || 0) + (au.tresNoDia || 0),
      janelas: au.janelas || 0, idasExtra: au.idasExtra || 0,
      idasDe1Aula: au.idasDe1Aula || 0, semProf: au.semProf || 0
    };
  }
  const podeGravarVersao = () => VER.onde === 'local' || VER.onde === 'carregando'
    || (VER.onde === 'banco' && PODE_CONF);

  /* ── onde as versões moram ── */
  function verLocal(uni) {
    try { const l = JSON.parse(LS.get(VER_CHAVE, uni) || '[]'); return Array.isArray(l) ? l : []; }
    catch (e) { return []; }
  }
  function verLocalGravar(uni, lista) { LS.set(VER_CHAVE, uni, JSON.stringify(lista)); }

  async function carregarVersoes(uni) {
    VER = { onde: 'carregando', lista: [], erro: '', motivo: '' };
    verDesenhar();
    try {
      const l = await rpcAno('horario_versoes', { p_unidade: uni });
      if ($('#selUni').value !== uni) return;
      VER = { onde: 'banco', lista: Array.isArray(l) ? l : [], erro: '', motivo: '' };
    } catch (e) {
      if ($('#selUni').value !== uni) return;
      if (semSql(e) || semAnoSql(e)) {
        VER = { onde: 'local', lista: verLocal(uni).slice().reverse(), erro: '',
                motivo: semAnoSql(e) ? 'ano' : 'sql' };
      } else {
        VER = { onde: 'erro', lista: [], erro: e.message || String(e), motivo: '' };
        console.warn('[horário] as versões não responderam:', e);
      }
    }
    verDesenhar();
    verPendenteDesenhar();
  }

  function nomeSugerido() {
    const usados = new Set(VER.lista.map(v => String(v.nome).toLowerCase()));
    for (let n = VER.lista.length + 1; ; n++) if (!usados.has(('versão ' + n))) return 'Versão ' + n;
  }

  /* grava a grade da TELA como versão nova; devolve { id, nome } ou lança */
  async function verSalvar(nome) {
    const R = ATUAL, uni = ED.uni;
    if (!R || !uni) throw new Error('não há grade na tela');
    nome = String(nome || '').replace(/\s+/g, ' ').trim();
    if (!nome) throw new Error('dê um nome à versão');
    const sem = semDaGrade(R);
    const corpo = { p_unidade: uni, p_nome: nome, p_slots: R.matriz.slots, p_grade: sem,
                    p_fixos: fixosSem(R), p_resumo: resumoDe(R), p_chave: chaveDaGrade(sem) };
    let feita;
    if (VER.onde === 'banco') {
      const r = await rpcAno('horario_versao_salvar', corpo);
      const x = Array.isArray(r) ? r[0] : r;
      feita = { id: x && x.id, nome: (x && x.nome) || nome };
    } else if (VER.onde === 'local') {
      const lista = verLocal(uni);
      if (lista.some(v => String(v.nome).toLowerCase() === nome.toLowerCase()))
        throw new Error(`já existe uma versão chamada "${nome}"; escolha outro nome`);
      if (lista.length >= VER_MAX_LOCAL)
        throw new Error(`este navegador já guarda ${VER_MAX_LOCAL} versões desta unidade; exclua alguma antes`);
      feita = { id: 'L' + Date.now(), nome };
      lista.push({ id: feita.id, nome, slots: corpo.p_slots, grade: sem, fixos: corpo.p_fixos,
                   resumo: corpo.p_resumo, chave: corpo.p_chave, criada_em: new Date().toISOString(),
                   criada_por: 'neste navegador', fixados: corpo.p_fixos.length });
      verLocalGravar(uni, lista);
    } else {
      throw new Error(VER.onde === 'erro' ? 'o banco não respondeu: ' + VER.erro : 'as versões ainda estão carregando');
    }
    ED.versao = feita;
    edGravar();
    await carregarVersoes(uni);
    return feita;
  }

  /* ── a pergunta do fim da geração ── */
  function verFoto(uni) {
    if (!ATUAL || ED.uni !== uni) return null;
    return { sem: semDaGrade(ATUAL), fixos: fixosSem(ATUAL), mexeu: ED.mexeu,
             versao: ED.versao || null, draft: LS.get(ED_CHAVE, uni) };
  }
  /* largar a pergunta sem descartar a TELA (trocar de unidade ou de ano):
   * a edição que estava guardada antes de gerar volta ao navegador */
  function verLargarPendente() {
    const p = PENDENTE;
    PENDENTE = null;
    if (p && p.antes && p.uni) {
      if (p.antes.draft == null) LS.del(ED_CHAVE, p.uni); else LS.set(ED_CHAVE, p.uni, p.antes.draft);
    }
    verPendenteDesenhar();
  }
  function verPendenteDesenhar() {
    const b = $('#verNova');
    if (!b) return;
    const p = PENDENTE;
    if (!p || p.uni !== $('#selUni').value) { b.hidden = true; b.innerHTML = ''; return; }
    if (!p.pronta) {
      /* parou antes de terminar (Parar, ou erro): só há o que desfazer */
      if (!p.antes) { b.hidden = true; return; }
      b.hidden = false;
      b.innerHTML = 'A busca parou antes de terminar. '
        + '<button type="button" class="hr-aba" id="verDescartar"><i class="bi bi-arrow-counterclockwise"></i> '
        + 'Voltar à grade de antes</button>';
    } else {
      if (!podeGravarVersao()) { PENDENTE = null; b.hidden = true; return; }
      b.hidden = false;
      b.innerHTML = '<i class="bi bi-question-circle-fill"></i> <b>Grade nova, ainda não gravada.</b> '
        + 'Quer guardá-la como uma versão? '
        + '<label class="ver-rot">Nome <input type="text" id="verNomeNova" maxlength="80" '
        + `value="${esc(nomeSugerido())}"></label> `
        + '<button type="button" class="btn btn-sm btn-primary" id="verGravarNova">'
        + '<i class="bi bi-bookmark-plus"></i> Gravar esta versão</button> '
        + '<button type="button" class="hr-aba" id="verDescartar">'
        + (p.antes ? '<i class="bi bi-arrow-counterclockwise"></i> Descartar e voltar à grade de antes'
                   : '<i class="bi bi-x-lg"></i> Descartar esta grade') + '</button>'
        + '<div class="small text-muted mt-1">A versão fica <b>só nesta escola</b>, no histórico, para '
        + 'comparar e restaurar depois — as outras escolas não a veem. Quando decidir qual vale, abra-a '
        + 'e clique em <b>Confirmar horário</b>: é isso que divulga o horário para as outras escolas. '
        + 'Você pode continuar mexendo nesta grade antes de decidir.</div>';
      $('#verGravarNova').addEventListener('click', async () => {
        const bt = $('#verGravarNova');
        bt.disabled = true;
        try {
          const v = await verSalvar($('#verNomeNova').value);
          PENDENTE = null;
          verPendenteDesenhar();
          prog(`<span class="bom"><i class="bi bi-bookmark-check-fill"></i> gravada como versão «${esc(v.nome)}»</span>`);
          confBarra();
        } catch (e) {
          bt.disabled = false;
          dizer('<b>A versão não foi gravada.</b> ' + esc(e.message), 'hr-erro');
        }
      });
      $('#verNomeNova').addEventListener('keydown', ev => { if (ev.key === 'Enter') $('#verGravarNova').click(); });
    }
    $('#verDescartar').addEventListener('click', verDescartar);
  }

  function verDescartar() {
    const p = PENDENTE;
    if (!p) return;
    PENDENTE = null;
    verPendenteDesenhar();
    pararWorker();
    const uni = p.uni;
    if (p.antes) {
      if (p.antes.draft == null) LS.del(ED_CHAVE, uni); else LS.set(ED_CHAVE, uni, p.antes.draft);
    }
    GERACAO++;
    const minha = GERACAO;
    if (!p.antes || !p.antes.sem) {
      ATUAL = null; $('#saida').innerHTML = '';
      ED.fixos.clear(); ED.mexeu = 0; ED.versao = null; ED.onde = []; ED.sel = null;
      prog('grade descartada.'); dizer('');
      confBarra();
      return;
    }
    prog('<i class="bi bi-hourglass-split"></i> voltando à grade de antes de gerar…');
    edRetomar(uni, { gradeSemantica: p.antes.sem }, pacote => {
      if (minha !== GERACAO) return;
      ED.fixos = fixosDeSem(p.antes.fixos, pacote);
      ED.mexeu = p.antes.mexeu || 0;
      ED.versao = p.antes.versao || null;
      desenhar(pacote, uni);
      dizer('');
      prog('grade descartada · de volta à grade de antes de gerar'
        + (ED.versao ? ` (versão «${esc(ED.versao.nome)}»)` : ''));
      $('#btnOutra').disabled = false;
      confBarra();
    });
  }

  /* ═══ "Ignorar outras unidades" ao gerar (pedido da SME em 2026-12-12) ═══
   * Gera SEM os horários que as outras unidades confirmaram ou receberam como
   * sugestão — nem como bloqueio, nem como trânsito, nem como "prefere não".
   * ⚠️ Vale só para a GERAÇÃO. A grade pronta é reconferida COM as outras
   * unidades (`gerar`), e o choque aparece marcado; confirmar continua
   * perguntando antes. 🚫 Não esconda o choque "porque a pessoa pediu para
   * ignorar": ignorar é não deixar o programa desviar dele, não fingir que
   * ele não existe — a outra escola continua vendo o horário dela ocupado.
   * O interruptor só aparece quando há horário de outra unidade. */
  const semOutrasLigado = () => { const c = $('#chkSemOutras'); return !!(c && c.checked && temFora()); };
  function semOutrasDesenhar() {
    const w = $('#semOutrasWrap');
    if (!w) return;
    w.hidden = !$('#selUni').value || !temFora();
    const r = $('#rotSemOutras');
    if (r) {
      const us = new Set([...OCUP_EXT, ...OCUP_SUG].map(o => uniLegivel(o.unidade)));
      r.textContent = us.size ? `(${[...us].slice(0, 3).join(', ')}${us.size > 3 ? ` e mais ${us.size - 3}` : ''})` : '';
    }
  }

  /* a grade da tela está guardada em algum lugar (versão ou confirmada)? */
  function telaGravada() {
    if (!ATUAL) return true;
    const k = chaveAtual();
    if (VER.lista.some(v => v.chave === k)) return true;
    return !!(CONF && chaveDaGrade(CONF.grade) === k);
  }

  async function verAbrir(id) {
    const uni = ED.uni || $('#selUni').value;
    const resumo = VER.lista.find(v => String(v.id) === String(id));
    if (!uni || !resumo) return;
    if (!ESC || !ESC.matriz) { dizer('A escola ainda está sendo montada; tente de novo em instantes.', 'hr-aviso'); return; }
    if (resumo.slots !== ESC.matriz.slots) {
      dizer(`A versão «${esc(resumo.nome)}» foi gravada com outro número de aulas por dia `
        + `(${resumo.slots} horários na semana, e a tela está com ${ESC.matriz.slots}). `
        + 'Ajuste <b>Aulas por dia</b> nos ajustes finos e abra de novo.', 'hr-aviso');
      return;
    }
    if (ATUAL && !telaGravada() && !window.confirm('A grade que está na tela não está gravada como versão '
      + `e será substituída pela versão «${resumo.nome}». Abrir mesmo assim?`)) return;
    let v;
    try {
      if (VER.onde === 'banco') {
        const r = await rpc('horario_versao', { p_id: Number(id) });
        v = Array.isArray(r) ? r[0] : r;
      } else v = verLocal(uni).find(x => String(x.id) === String(id));
      if (!v || !v.grade) throw new Error('versão não encontrada');
    } catch (e) {
      dizer('<b>Não foi possível abrir a versão.</b> ' + esc(e.message), 'hr-erro');
      return;
    }
    if (PENDENTE) verLargarPendente();
    pararWorker();
    GERACAO++;
    const minha = GERACAO;
    prog(`<i class="bi bi-hourglass-split"></i> abrindo a versão «${esc(v.nome)}»…`);
    edRetomar(uni, { gradeSemantica: v.grade }, pacote => {
      if (minha !== GERACAO) return;
      ED.fixos = fixosDeSem(v.fixos, pacote);
      ED.mexeu = 0;
      ED.versao = { id: v.id, nome: v.nome };
      desenhar(pacote, uni);
      edGravar();
      dizer('');
      prog(`<i class="bi bi-bookmark-check"></i> versão «${esc(v.nome)}» aberta · `
        + `gravada em ${esc(dataHora(v.criada_em))}` + (v.criada_por ? ' por ' + esc(v.criada_por) : '')
        + ' · ela está na tela; para valer para as outras unidades, <b>confirme</b>');
      /* ⚠️ a base muda todo dia útil: a versão volta mesmo assim, e a tela diz
       * o que não coube onde estava */
      if (pacote.reposicionadas || pacote.outroProfessor)
        dizer('A planilha mudou desde que esta versão foi gravada: '
          + (pacote.reposicionadas ? `${pacote.reposicionadas} aula(s) foram para um horário vago da turma` : '')
          + (pacote.reposicionadas && pacote.outroProfessor ? ' e ' : '')
          + (pacote.outroProfessor ? `${pacote.outroProfessor} aula(s) estão com outro professor` : '')
          + '. Confira a grade.', 'hr-aviso');
      $('#btnOutra').disabled = false;
      confBarra();
    });
  }

  async function verRenomear(id) {
    const v = VER.lista.find(x => String(x.id) === String(id));
    if (!v) return;
    const novo = window.prompt('Novo nome da versão:', v.nome);
    if (novo == null) return;
    const nome = novo.replace(/\s+/g, ' ').trim();
    if (!nome || nome === v.nome) return;
    const uni = ED.uni || $('#selUni').value;
    try {
      if (VER.onde === 'banco') await rpc('horario_versao_renomear', { p_id: Number(id), p_nome: nome });
      else {
        const lista = verLocal(uni);
        if (lista.some(x => String(x.id) !== String(id) && String(x.nome).toLowerCase() === nome.toLowerCase()))
          throw new Error(`já existe uma versão chamada "${nome}"; escolha outro nome`);
        const x = lista.find(y => String(y.id) === String(id));
        if (x) { x.nome = nome; x.renomeada_em = new Date().toISOString(); }
        verLocalGravar(uni, lista);
      }
      if (ED.versao && String(ED.versao.id) === String(id)) { ED.versao.nome = nome; edGravar(); }
      await carregarVersoes(uni);
    } catch (e) {
      dizer('<b>A versão não foi renomeada.</b> ' + esc(e.message), 'hr-erro');
    }
  }

  async function verExcluir(id) {
    const v = VER.lista.find(x => String(x.id) === String(id));
    if (!v) return;
    if (!window.confirm(`Excluir a versão «${v.nome}»? Ela sai do histórico e não volta. `
      + 'A grade que está na tela não muda.')) return;
    const uni = ED.uni || $('#selUni').value;
    try {
      if (VER.onde === 'banco') await rpc('horario_versao_excluir', { p_id: Number(id) });
      else verLocalGravar(uni, verLocal(uni).filter(x => String(x.id) !== String(id)));
      if (ED.versao && String(ED.versao.id) === String(id)) { ED.versao = null; edGravar(); }
      await carregarVersoes(uni);
    } catch (e) {
      dizer('<b>A versão não foi excluída.</b> ' + esc(e.message), 'hr-erro');
    }
  }

  /* ── o painel ── */
  function verDesenhar() {
    const d = $('#detVersoes');
    if (!d) return;
    const uni = $('#selUni').value;
    if (!uni || VER.onde === 'nada') { d.hidden = true; return; }
    d.hidden = false;
    const rot = $('#rotVer'), corpo = $('#verCorpo');
    if (VER.onde === 'carregando') { rot.textContent = '(consultando…)'; corpo.innerHTML = ''; return; }
    if (VER.onde === 'erro') {
      rot.textContent = '(não responderam)';
      corpo.innerHTML = '<div class="hr-erro mb-0"><b>Não foi possível ler as versões.</b> ' + esc(VER.erro) + '</div>';
      return;
    }
    const k = chaveAtual();
    const kConf = CONF && CONF.grade ? chaveDaGrade(CONF.grade) : null;
    const naTela = k ? VER.lista.find(v => v.chave === k) : null;
    const n = VER.lista.length;
    rot.textContent = `(${n} gravada${n === 1 ? '' : 's'}`
      + (naTela ? ` · na tela: «${naTela.nome}»)` : ATUAL && ED.versao ? ` · na tela: «${ED.versao.nome}», alterada)` : ')');
    let h = '<p class="small text-muted mb-2">';
    h += VER.onde === 'banco'
      ? 'Ficam no banco: qualquer computador da escola vê o mesmo histórico. '
      : (VER.motivo === 'ano'
          ? `<b>Ficam só neste navegador</b>: o banco ainda não separa os anos (falta rodar o <code>horario-ano.sql</code>), e o horário de ${anoDaTela()} não pode ir para lá. `
          : '<b>Ficam só neste navegador</b>: o banco ainda não guarda versões (falta rodar o <code>horario-versoes.sql</code>). ');
    h += 'As versões ficam <b>só nesta escola</b>: as outras escolas não as veem. Abrir uma versão só '
      + 'põe a grade na tela; para divulgar o horário às outras escolas, abra a versão escolhida e clique '
      + 'em <b>Confirmar horário</b>.</p>';
    if (podeGravarVersao() && ATUAL) {
      if (naTela) h += `<p class="small mb-2">A grade da tela já está gravada como <b>«${esc(naTela.nome)}»</b>.</p>`;
      else h += '<div class="ver-form mb-2"><label class="ver-rot">Gravar a grade da tela como '
        + `<input type="text" id="verNomeTela" maxlength="80" value="${esc(nomeSugerido())}"></label> `
        + '<button type="button" class="btn btn-sm btn-outline-primary" id="verGravarTela">'
        + '<i class="bi bi-bookmark-plus"></i> Gravar versão</button></div>';
    }
    if (!n) {
      h += '<p class="small text-muted mb-0">Nenhuma versão gravada ainda. Ao terminar de gerar uma grade, '
        + 'a tela pergunta se você quer gravá-la.</p>';
    } else {
      const pode = podeGravarVersao();
      h += '<table class="ver-tab"><thead><tr><th>Versão</th><th>Gravada</th><th>Na grade</th><th></th></tr></thead><tbody>';
      for (const v of VER.lista) {
        /* ⚠️ o resumo vem do banco, gravado por um cliente: só NÚMERO entra no HTML */
        const n0 = x => (Number.isFinite(Number(x)) ? Math.max(0, Math.round(Number(x))) : null);
        const r0 = v.resumo && typeof v.resumo === 'object' ? v.resumo : {};
        const r = { problemas: n0(r0.problemas), janelas: n0(r0.janelas), idasExtra: n0(r0.idasExtra) };
        const fixados = n0(v.fixados) || 0;
        const selos = (k && v.chave === k ? ' <span class="ver-selo tela">na tela</span>' : '')
          + (kConf && v.chave === kConf ? ' <span class="ver-selo conf">é a confirmada</span>' : '');
        const nums = [
          r.problemas != null ? `<span class="${r.problemas ? 'ruim' : 'bom'}">${r.problemas} problema${r.problemas === 1 ? '' : 's'}</span>` : '',
          r.janelas != null ? `${r.janelas} janela${r.janelas === 1 ? '' : 's'}` : '',
          r.idasExtra != null ? `${r.idasExtra} ida${r.idasExtra === 1 ? '' : 's'} a mais` : '',
          fixados ? `${fixados} fixado${fixados === 1 ? '' : 's'}` : ''
        ].filter(Boolean).join(' · ');
        h += `<tr><td><b>${esc(v.nome)}</b>${selos}</td>`
          + `<td>${esc(dataHora(v.criada_em))}${v.criada_por ? '<br><span class="text-muted">' + esc(v.criada_por) + '</span>' : ''}</td>`
          + `<td>${nums}</td><td class="ver-acoes">`
          + `<button type="button" class="hr-aba" data-ver-abrir="${esc(v.id)}"${k && v.chave === k ? ' disabled' : ''}>`
          + '<i class="bi bi-box-arrow-in-down"></i> Abrir</button>'
          + (pode ? ` <button type="button" class="hr-aba" data-ver-renomear="${esc(v.id)}">Renomear</button>`
            + ` <button type="button" class="hr-aba" data-ver-excluir="${esc(v.id)}">`
            + '<i class="bi bi-trash"></i> Excluir</button>' : '')
          + '</td></tr>';
      }
      h += '</tbody></table>';
    }
    corpo.innerHTML = h;
    const bg = $('#verGravarTela');
    if (bg) {
      bg.addEventListener('click', async () => {
        bg.disabled = true;
        try {
          const v = await verSalvar($('#verNomeTela').value);
          if (PENDENTE) { PENDENTE = null; verPendenteDesenhar(); }
          prog(`<span class="bom"><i class="bi bi-bookmark-check-fill"></i> gravada como versão «${esc(v.nome)}»</span>`);
          confBarra();
        } catch (e) {
          bg.disabled = false;
          dizer('<b>A versão não foi gravada.</b> ' + esc(e.message), 'hr-erro');
        }
      });
      $('#verNomeTela').addEventListener('keydown', ev => { if (ev.key === 'Enter') bg.click(); });
    }
    corpo.querySelectorAll('[data-ver-abrir]').forEach(b => b.addEventListener('click', () => verAbrir(b.dataset.verAbrir)));
    corpo.querySelectorAll('[data-ver-renomear]').forEach(b => b.addEventListener('click', () => verRenomear(b.dataset.verRenomear)));
    corpo.querySelectorAll('[data-ver-excluir]').forEach(b => b.addEventListener('click', () => verExcluir(b.dataset.verExcluir)));
  }

  /* ─────────────────────────── o Worker ─────────────────────────── */

  function pararWorker() {
    if (worker) { worker.terminate(); worker = null; }
    $('#btnParar').hidden = true;
    $('#btnGerar').disabled = false;
  }

  async function gerar(uni, semente, fixos) {
    GERACAO++;
    const minha = GERACAO;
    /* ⚠️ A FOTO do que estava na tela vem ANTES de tudo, para "Descartar"
     * poder voltar a ela (ver as VERSÕES). Com uma pergunta ainda aberta, a
     * foto é a de antes da primeira geração não decidida. */
    const antes = PENDENTE && PENDENTE.uni === uni ? PENDENTE.antes : verFoto(uni);
    PENDENTE = { uni, antes, pronta: false };
    verPendenteDesenhar();
    /* ⚠️ "Ignorar outras unidades" vale para ESTA geração, lido agora */
    const semOutras = semOutrasLigado();
    /* ⚠️ A ocupação das outras unidades TEM de estar aqui antes de gerar:
     * gerar sem ela poria o professor num horário em que ele está noutra
     * escola, e o choque só apareceria na confirmação. */
    try { await CARGA_BANCO; } catch (e) {}
    if (minha !== GERACAO) return;
    const linhas = POR_UNIDADE.get(uni) || [];
    /* a conferência da edição precisa das MESMAS linhas */
    ED.linhas = linhas; ED.uni = uni;
    /* ⚠️ Gerar de novo SEM fixos é começar do zero: a edição some junto, e a
     * tela não pode fingir que ela continua valendo. Com fixos, é o
     * "Reacomodar o resto" e eles seguem de pé. */
    if (!fixos) { ED.fixos.clear(); ED.onde = []; ED.mexeu = 0; ED.sel = null;
      LS.del(ED_CHAVE, uni); }
    ED.versao = null;   // a grade que vai sair não é versão nenhuma até ser gravada
    if (!linhas.length) { dizer('A planilha não tem aulas.', 'hr-erro'); return; }
    pararWorker();
    dizer('');
    $('#saida').innerHTML = '';
    $('#btnGerar').disabled = true;
    $('#btnOutra').disabled = true;
    $('#btnParar').hidden = false;
    prog('<i class="bi bi-hourglass-split"></i> montando a escola…');

    worker = new Worker('horario-worker.js?local=1');
    const t0 = Date.now();
    worker.onmessage = ev => {
      const m = ev.data;
      if (m.tipo === 'escola') {
        guardarEscola(m, uni, false);   // via da GERAÇÃO: 🚫 nunca retoma
        const f = m.fora;
        prog(`${m.turmas} turmas em ${m.turnos.join(' + ')} · ${m.aulas} aulas · `
          + `${m.professores} professores · ${m.semDono} a atribuir`
          + (f.naoEhTurma ? ` · ${f.naoEhTurma} linhas fora da grade (projeto, substituição, apoio)` : ''));
        if (m.avisoDisponibilidade) dizer(esc(m.avisoDisponibilidade), 'hr-aviso');
      } else if (m.tipo === 'verificacao') {
        if (m.veredicto === 'impossivel') {
          dizer('<b>A grade não existe — e o solver nem foi chamado.</b><ul class="mb-0">'
            + m.impossiveis.map(a => `<li>${esc(a.texto)}</li>`).join('') + '</ul>'
            + '<p class="mb-0 mt-2" style="font-size:.82rem">Isto foi provado por CONTAGEM, '
            + 'em milissegundos: enquanto um desses impedimentos valer, nenhuma grade fecha. '
            + 'O caminho é mexer na atribuição, não no tempo de busca.'
            + (OCUP_EXT.length ? ' Os horários em que os professores já têm aula em outra '
              + 'unidade, que confirmou o horário dela, contam como indisponíveis.' : '')
            + '</p>', 'hr-erro');
        } else if (m.avisos.length) {
          dizer('<b>No limite, mas possível:</b><ul class="mb-0">'
            + m.avisos.map(a => `<li>${esc(a.texto)}</li>`).join('') + '</ul>');
        }
      } else if (m.tipo === 'progresso') {
        if (m.fase === 'valida') {
          prog(`<span class="bom"><i class="bi bi-check-circle-fill"></i> grade válida em ${m.ms} ms</span>`
            + ' — daqui em diante é só melhorar…');
        } else {
          prog(`<span class="bom"><i class="bi bi-check-circle-fill"></i> grade válida</span>`
            + ` · melhorando: ${m.custo} pontos de incômodo (${(m.ms / 1000).toFixed(1)} s)`);
        }
      } else if (m.tipo === 'pronto') {
        ULTIMO = m;
        prog(`pronto em ${(m.ms / 1000).toFixed(1)} s · ${m.iteracoes.toLocaleString('pt-BR')} trocas testadas`
          + (m.valida ? '' : ' · <span class="ruim">a grade tem problema'
              + (ED.fixos.size ? ' — veja abaixo' : ': a busca não fechou uma grade válida') + '</span>'));
        if (!m.valida) {
          /* ⚠️ PRIMEIRO: o problema é o que o GESTOR fixou? Se cada célula que
           * a conferência marcou está num horário FIXADO por ele, a grade não
           * fechou porque ele não quis que fechasse — a troca é livre e o
           * choque é dele. Mandar "tente mais tempo de busca" aqui é conselho
           * ERRADO: nenhum tempo move uma aula fixa, e a disponibilidade não
           * tem nada com isso. O que resolve é soltar uma das duas pontas. */
          const marcadas = (m.auditoria && m.auditoria.onde) || [];
          const soNosFixos = ED.fixos.size > 0 && marcadas.length > 0
            && marcadas.every(o => ED.fixos.has(kFixo(o.turma, o.slot)));
          if (soNosFixos) {
            dizer('O resto da grade foi reacomodado em volta, mas <b>o conflito que você fixou '
              + 'continua lá</b> — e continuaria com qualquer tempo de busca, porque as duas '
              + 'aulas estão fixadas. Para o programa resolvê-lo, mova uma das duas de volta '
              + 'para um horário livre, ou use <b>Desfazer os ajustes</b>.', 'hr-erro');
          } else {
            /* ⚠️ A disponibilidade entra nesta frase, e não é detalhe: ela é o
             * aperto que a pessoa acabou de criar, e o mais fácil de soltar.
             * Sem citá-la, quem marcou cinco professores vai aumentar o tempo
             * de busca de 20 s para 5 min e continuar sem grade. */
            const nMarc = dispMarcados();
            dizer('O tempo acabou antes de fechar uma grade válida, e nenhum impedimento foi '
              + 'PROVADO por contagem. Tente mais tempo de busca, ou solte as janelas'
              + (nMarc ? `, ou libere horários na disponibilidade (${nMarc} professor(es) marcado(s))` : '')
              + '.', 'hr-erro');
          }
        }
        desenhar(m, uni);
        /* com fixos (reacomodar), o arranjo NOVO é o que fica guardado */
        if (ED.mexeu || ED.fixos.size) edGravar();
        if (PENDENTE && PENDENTE.uni === uni) PENDENTE.pronta = true;
        verPendenteDesenhar();
        confBarra();
        pararWorker();
        $('#btnOutra').disabled = false;
        /* ⚠️ Gerada SEM as outras unidades, a grade é RECONFERIDA com elas:
         * o programa não as levou em conta, mas a tela não pode esconder o
         * choque que existe — ele aparece marcado, e confirmar pergunta antes. */
        if (semOutras && temFora()) edConferirAgora().then(() => {
          const au = (ATUAL && ATUAL.auditoria) || {};
          const n = (au.emOutraEscola || 0) + deslocDe(au);
          prog(`pronto · gerada <b>sem considerar as outras unidades</b> · `
            + (n ? `<span class="ruim">${n} horário(s) em choque ou sem deslocamento com outra unidade</span> — marcados na grade`
                 : '<span class="bom">mesmo assim, sem choque com outra unidade</span>'));
        });
      } else if (m.tipo === 'erro') {
        dizer('Não foi possível montar: ' + esc(m.mensagem), 'hr-erro');
        prog('');
        pararWorker();
        verPendenteDesenhar();
      } else if (m.tipo === 'fim') {
        prog('');
        pararWorker();
      }
    };
    worker.onerror = e => {
      dizer('O montador de grade falhou: ' + esc(e.message || 'erro no Worker'), 'hr-erro');
      prog(''); pararWorker();
    };
    worker.postMessage({
      tipo: 'montar', registros: linhas,
      limiteMs: Number($('#selMs').value),
      tetoJanelas: Number($('#selJan').value),
      minimoPorPeriodo: Number($('#selPiso').value),
      /* 9 na tela = "sem limite": o Worker recebe um número alto, e o teto
       * deixa de morder sozinho, sem precisar de um caso especial no solver */
      folgaComparecimentos: $('#selFolga').value === '9' ? 999 : Number($('#selFolga').value),
      posicoesPorDia: $('#selPos').value ? Number($('#selPos').value) : null,
      semente: semente || 12345,
      comNome: true,
      marcacoes: dispParaWorker(),
      ocupacaoExterna: semOutras ? null : ocupParaWorker(),
      ocupacaoSugerida: semOutras ? null : ocupSugParaWorker(),
      fixos: fixos || null
    });
    void t0;
  }

  /* ─────────────────────────── início ─────────────────────────── */

  /* lê a base do ANO da tela e monta a lista de unidades; com `manter`,
   * a unidade que estava escolhida continua, se existir no outro ano */
  function carregarBase(plan) {
    PLANILHA = plan;
    const sel = $('#selUni');
    POR_UNIDADE = new Map();
    if (plan && plan.regs.length) POR_UNIDADE.set(plan.escola, plan.regs);
    LINHAS = plan ? plan.regs : [];
    sel.innerHTML = plan
      ? `<option value="${esc(plan.escola)}">${esc(plan.escola)}</option>`
      : '<option value="">suba a planilha da escola</option>';
    sel.value = plan ? plan.escola : '';
    $('#btnGerar').disabled = !sel.value;
    $('#btnOutra').disabled = true;
    ATUAL = null; $('#saida').innerHTML = '';
    if (sel.value) montarEscola(sel.value);
    else { $('#detDisp').hidden = true; $('#detVersoes').hidden = true; }
    return true;
  }

  async function iniciar() {
    if (window.__HORARIO_FORA) return;
    const sel = $('#selUni');
    window.MapaHorarioEscola = {
      /* a planilha lida (ver horario-planilha.js) entra por aqui */
      usarPlanilha(plan) {
        if (PENDENTE && PENDENTE.pronta && podeGravarVersao() && !window.confirm('A grade gerada '
          + 'ainda não foi gravada como versão e se perde ao trocar a planilha. Trocar mesmo assim?')) return false;
        if (PENDENTE) verLargarPendente();
        GERACAO++; pararWorker(); dizer('');
        try { localStorage.setItem(PLAN_CHAVE, JSON.stringify(plan)); } catch (e) {}
        carregarBase(plan);
        return true;
      },
      planilha: () => PLANILHA
    };
    carregarBase(planilhaGuardada());

    let uniAntes = sel.value;
    sel.addEventListener('change', () => {
      /* ⚠️ uma grade gerada e ainda não gravada se perde ao trocar de
       * unidade: a pessoa decide, e "não" desfaz a troca */
      if (PENDENTE && PENDENTE.pronta && podeGravarVersao() && !window.confirm('A grade gerada ainda não foi '
        + 'gravada como versão e se perde ao trocar de unidade. Trocar mesmo assim?')) {
        sel.value = uniAntes; return;
      }
      uniAntes = sel.value;
      if (PENDENTE) verLargarPendente();
      GERACAO++; pararWorker();
      $('#btnGerar').disabled = !sel.value;
      $('#btnOutra').disabled = true;
      $('#saida').innerHTML = ''; dizer('');
      montarEscola(sel.value);
    });
    aplicarPerfil($('#selPerfil').value);
    $('#selPerfil').addEventListener('change', () => aplicarPerfil($('#selPerfil').value));
    /* ⚠️ "Aulas por dia" muda o TAMANHO da matriz, e a disponibilidade é
     * marcada por slot dela: trocar aqui obriga a remontar, senão o painel
     * ficaria mostrando uma grade que já não é a da escola. */
    $('#selPos').addEventListener('change', () => { if (sel.value) montarEscola(sel.value); });
    for (const id of ['#selJan', '#selPiso', '#selFolga']) {
      $(id).addEventListener('change', () => {
        /* mexer num número pode recair EXATAMENTE num perfil — então o
         * seletor acompanha em vez de ficar mentindo */
        const nome = perfilDosCampos();
        if (nome) $('#selPerfil').value = nome;
        rotularPerfil(nome);
      });
    }
    $('#btnGerar').addEventListener('click', () => { SEMENTE = 12345; gerar(sel.value, SEMENTE); });
    /* ⚠️ "Outra possibilidade" é só outra SEMENTE (pedido da SME em
     * 2026-11-29: "uma opção de gerar novamente, a gente ir fazendo outras
     * possibilidades"). O recozimento é aleatório, então semente nova dá
     * outra grade igualmente válida — não é "melhorar", é outra opção. */
    $('#btnOutra').addEventListener('click', () => {
      SEMENTE = proximaSemente(SEMENTE);
      /* ⚠️ com horários fixados, a outra possibilidade é a do RESTO: os
       * fixados seguem de pé (pedido da SME em 2026-12-04) */
      gerar(sel.value, SEMENTE, ATUAL && ED.fixos.size && ED.uni === sel.value ? fixosParaSolver() : undefined);
    });
    $('#btnParar').addEventListener('click', () => { pararWorker(); prog('busca interrompida.'); verPendenteDesenhar(); });
    /* sair com uma grade gerada e não gravada: o navegador pergunta */
    window.addEventListener('beforeunload', ev => {
      if (PENDENTE && PENDENTE.pronta && podeGravarVersao()) { ev.preventDefault(); ev.returnValue = ''; }
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', iniciar);
  } else iniciar();

})();
