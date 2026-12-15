'use strict';
/* =====================================================================
 * horario-regra.js  —  da base `turmas` à escola que o solver entende
 *
 * ⚠️ ESTE ARQUIVO MORA NA RAIZ porque ele é LIDO PELA TELA: `tools/` não vai
 * ao ar (publicação por inclusão, §9 do CLAUDE.md). As ferramentas de
 * medição (`tools/horario/`) carregam ESTE arquivo. 🚫 Não faça uma segunda
 * cópia para a tela.
 *
 * Ele responde uma pergunta só: dadas as LINHAS da base de atribuição (a
 * tabela `turmas`, carregada todo dia útil do CODERP-GPR), quais são as
 * turmas, os professores, as aulas e a matriz de horários desta escola?
 *
 * ⚠️ AS REGRAS SÃO AS DO MAPA, e ele não tem nenhuma própria: o que é turma
 * vem de `MapaTurmasRede.classificarAno` e quem está na sala vem de
 * `MapaAtribuicao.isAtribuido`/`isSubstituto` — as mesmas que as telas de
 * Atribuição, Retrato e Boletim usam. 🚫 Não escreva aqui uma segunda versão
 * de nenhuma das duas: elas divergiriam na primeira correção.
 *
 * ⚠️ NOME DE PROFESSOR é opcional e nunca obrigatório. A base `turmas` não o
 * tem (de propósito: §1 do CLAUDE.md, "O afastamento entra como
 * SINALIZADOR, nunca como texto"), então na tela o rótulo é o CÓDIGO. A
 * grade com nome existe só na medição, por bandeira explícita.
 * ===================================================================== */

(function (raiz) {

  const DIAS = ['SEG', 'TER', 'QUA', 'QUI', 'SEX'];

  /* ⚠️ As duas regras do MAPA vêm de FORA, e os dois mundos as entregam de
   * jeitos diferentes: na tela e no Worker elas estão em `window`/`self`
   * (`MapaTurmasRede`, `MapaAtribuicao`), postas pelos `<script>`; no Node,
   * `turmas-rede.js` é CommonJS mas o `atribuicao-regra.js` fala com
   * `window`, e por isso quem o carrega (num contexto com `window` de
   * mentira) tem de INJETÁ-LO com `usarRegras`. 🚫 Não resolva isso
   * reimplementando `isAtribuido` aqui: é a regra única de saldo do MAPA,
   * usada por nove telas. */
  let _TR = null, _AT = null;
  function usarRegras(r) { if (r.TR) _TR = r.TR; if (r.AT) _AT = r.AT; }
  function regras() {
    const TR = _TR || raiz.MapaTurmasRede
      || (typeof require === 'function' ? require('./turmas-rede.js') : null);
    const AT = _AT || raiz.MapaAtribuicao || null;
    if (!TR) throw new Error('horario-regra: falta turmas-rede.js (MapaTurmasRede)');
    if (!AT) throw new Error('horario-regra: falta atribuicao-regra.js (MapaAtribuicao) — '
      + 'no Node, injete com MapaHorario.usarRegras({ AT })');
    return { TR, AT };
  }

  /* ⚠️ A ESCOLA TEM TURNOS, e eles NÃO são mais horários do mesmo dia: são
   * grades paralelas que compartilham os PROFESSORES. A José Delibo tem 10
   * turmas de manhã e 10 de tarde (relatório real de 2026-11-30), e tratar
   * tudo como um turno só fez o verificador declarar IMPOSSÍVEL uma escola
   * que cabe: um professor com 32 aulas não entra em 30 horários, mas entra
   * em 19 de manhã mais 13 de tarde.
   *
   * O modelo é o PERÍODO (dia × turno): a matriz tem `dias.length × turnos`
   * períodos de `posicoesPorDia` posições, e o slot é `período × PD + posição`
   * — a mesma aritmética de antes, que é o que deixa o solver inteiro
   * agnóstico a turno. A turma pertence a UM turno e só se move nos slots
   * dele; o professor é contado nos slots GLOBAIS, e é por isso que ele não
   * pode estar numa turma da manhã e noutra da tarde no mesmo horário.
   * 🚫 Não trate os turnos como 12 posições do mesmo dia: o intervalo entre
   * eles não é recreio, a janela não atravessa o almoço, e o teto de duas
   * aulas da mesma disciplina por dia passaria a valer para duas turmas
   * diferentes somadas. */
  function criarMatriz(posicoesPorDia = 6, dias = DIAS, recreioApos = 3, turnos = ['M'],
                       posPorTurno = null) {
    const nDias = dias.length, periodos = nDias * turnos.length;
    const slots = periodos * posicoesPorDia;
    const blocos = [];
    for (let i = 0; i < posicoesPorDia; i++) {
      if (i === 0 || i === recreioApos) blocos.push([]);
      blocos[blocos.length - 1].push(i);
    }
    const iTurno = new Map(turnos.map((t, i) => [t, i]));
    /* ⚠️ CADA FAIXA DO DIA PODE TER UM TAMANHO PRÓPRIO, e é isso que deixa a
     * Etapa integral existir: manhã 5 aulas, intermediário 2 (alimentação e
     * relaxamento) e tarde 4 — 11 no dia. A aritmética do slot continua
     * `período × PD + posição`, com PD sendo a MAIOR faixa, e quem encurta a
     * faixa é só `slotsDoTurno`: as posições acima do tamanho dela
     * simplesmente não existem para nenhuma turma. 🚫 Não troque isso por um
     * PD por faixa: o slot deixaria de ser um número único e o solver, o
     * verificador e a auditoria inteiros teriam de aprender dois índices. */
    const posDoTurno = tn => {
      const n = posPorTurno && posPorTurno[tn];
      return n > 0 ? Math.min(n, posicoesPorDia) : posicoesPorDia;
    };
    const per = s => Math.floor(s / posicoesPorDia);
    return {
      dias, turnos, nDias, periodos, posicoesPorDia, slots, recreioApos, blocos,
      per, pos: s => s % posicoesPorDia,
      /* o DIA DE CALENDÁRIO do período: manhã e tarde de segunda são o mesmo
       * dia, e é por ele que se mede se valeu a viagem à escola */
      diaDoPeriodo: d => d % nDias,
      turnoDoPeriodo: d => turnos[Math.floor(d / nDias)],
      periodosDoTurno: tn => Array.from({ length: nDias }, (_, i) => iTurno.get(tn) * nDias + i),
      posicoesDoTurno: posDoTurno,
      /* ⚠️ `lim` encurta ainda mais, para a TURMA: a Etapa parcial de 25 aulas
       * numa faixa de 6 (a escola tem Ciclos de 28) ocupa 5 posições por dia,
       * nunca 6. Sem isso ela recebia 30 horários para 25 aulas, e os 5 que
       * sobram viravam buraco espalhado pela semana — inclusive ANTES da
       * primeira aula, porque a regra dura proíbe janela no MEIO do turno e
       * nada dizia do começo. Criança de Educação Infantil não chega na 2ª
       * aula. 🚫 Não devolva a folga à turma "para o solver ter espaço": a
       * folga que a grade às vezes precisa é o "Aulas por dia" dos ajustes
       * finos, que a pessoa liga sabendo o que está fazendo. */
      /* ⚠️ `porDia` encurta DIA A DIA: a turma de PEB I de 28 aulas tem
       * 6, 5, 6, 5 e 6 aulas de segunda a sexta (regra da SME, 2026-12-08), e
       * a 6ª aula de terça e de quinta não existe para ela. Ver
       * `DIA_PEB_I_28`. Sem `porDia`, todo dia tem `lim` posições, como antes. */
      slotsDoTurno: (tn, lim, porDia) => {
        const base = iTurno.get(tn) * nDias * posicoesPorDia, out = [];
        const np = Math.min(posDoTurno(tn), lim > 0 ? lim : posicoesPorDia);
        for (let d = 0; d < nDias; d++) {
          const nd = porDia && porDia[d] > 0 ? Math.min(np, porDia[d]) : np;
          for (let i = 0; i < nd; i++) out.push(base + d * posicoesPorDia + i);
        }
        return out;
      },
      /* compatível com o uso antigo: `dia(s)` era o período quando havia um
       * turno só, e continua sendo o período — quem quer o calendário usa
       * `diaDoPeriodo`. */
      dia: per,
      nome: s => (turnos.length > 1 ? turnos[Math.floor(per(s) / nDias)] + '\u00b7' : '')
        + `${dias[per(s) % nDias]}-${(s % posicoesPorDia) + 1}`,
      doDia: d => Array.from({ length: posicoesPorDia }, (_, i) => d * posicoesPorDia + i)
    };
  }

  /* quem está na sala, pela regra do MAPA: código, ou null quando é saldo */
  function profDaLinha(l, AT) {
    if (!AT.isAtribuido(l)) return null;                    // saldo
    const cod = AT.isSubstituto(l) ? l.codigo_professor_sub : l.codigo_professor_prop;
    return cod ? 'P' + String(cod).replace(/\D/g, '') : null;
  }

  /* O nome só existe quando a origem o trouxe. É sempre o de QUEM ESTÁ NA
   * SALA — titular ou substituto, pela mesma regra que escolheu o código.
   * 🚫 Não misture: mostrar o nome do titular na aula que o substituto dá é
   * pior que não mostrar nome nenhum. */
  function nomeDaLinha(l, AT) {
    const n = AT.isSubstituto(l) ? l.nome_professor_sub : l.nome_professor_prop;
    return (n && String(n).trim()) || null;
  }

  /* ⚠️ SEM ACENTO, sempre. A disciplina passa por `nomeDisc` e chega como
   * "Magistério II"; o teste contra /MAGISTERIO/ não casa, e o regente deixa
   * de ser reconhecido — medido em 2026-11-30, e o sintoma foi a escola
   * inteira sair "impossível". 🚫 Não compare texto da origem sem tirar o
   * acento primeiro. */
  const semAcento = x => String(x || '').normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '').toUpperCase();
  const ehRegencia = d => /MAGISTERIO|REGENCIA/.test(semAcento(d));
  /* ⚠️ O registro pode DIZER que é regência (`regencia: true`), sem depender
   * do nome da disciplina: é o caminho da planilha das escolas particulares,
   * em que o professor polivalente da turma não se chama "Magistério". Na
   * base do GPR o campo não vem, e vale o nome, como sempre. */
  const regDeRegencia = r => r.regencia === true || ehRegencia(r.disciplina);

  /* ⚠️ Só o que é TURMA entra na grade. Liminar, substituição, complemento,
   * sala de recursos e projeto sem turma não são aula de uma classe num
   * horário.
   * ⚠️ E quem decide isso é o PRÓPRIO `turmas-rede.js`, pelo campo `turma`
   * de cada segmento — não uma lista escrita aqui. Lista à mão envelhece
   * calada: segmento novo na rede entraria na grade como se fosse turma, ou
   * (pior) uma chave renomeada lá deixaria de casar aqui e a exclusão
   * simplesmente pararia de valer. A lista fixa fica só como reserva, para
   * versão antiga do módulo que não exponha `SEGMENTOS`. */
  const FORA_RESERVA = ['Liminar', 'Complem', 'Especial', 'Outros'];
  function foraDaGrade(TR) {
    const S = TR && TR.SEGMENTOS;
    if (!Array.isArray(S) || !S.length) return FORA_RESERVA;
    return S.filter(x => !x.turma).map(x => x.key);
  }

  /* ⚠️ AS CHAVES DE SEGMENTO NÃO TÊM ESPAÇO: são `FundI` e `FundII`, não
   * "Fund I". Medido em 2026-11-30: a comparação com `'Fund I'` nunca casava,
   * e TODA turma de 1º a 5º ano era rotulada como anos finais — inclusive na
   * primeira escola real que rodou. Não mudou grade nenhuma (hoje só o
   * rótulo e o `especialistaF1`, que está vazio, dependem disso), mas era
   * uma mina: no dia em que uma regra de anos iniciais entrar, ela não
   * valeria para ninguém e nada acusaria. 🚫 Não escreva essas chaves de
   * memória — elas estão em `MapaTurmasRede.SEGMENTOS`. */
  const CHAVES_F1 = ['Ciclos', 'Etapas', 'FundI'];

  /* ⚠️ A FAIXA 'J' É O INTERMEDIÁRIO da Etapa integral, e ela NÃO vem da
   * base: os códigos de período do GPR são M, T, N e I. Ela é criada pelo
   * quadro, e a ordem do dia é esta lista — 🚫 não ordene por 'MTNI', que
   * jogaria o intermediário para antes da manhã (indexOf devolve -1). */
  const ORDEM_TURNO = ['M', 'J', 'T', 'N', 'I'];
  const ordTurno = t => { const i = ORDEM_TURNO.indexOf(t); return i < 0 ? 99 : i; };

  /* ===================================================================
   * AS FAIXAS DO DIA DA EDUCAÇÃO INFANTIL
   *
   * ⚠️ O QUADRO DAS ETAPAS JÁ ESTÁ NA BASE — medido em 2026-12-02 no
   * relatório "Todas as Aulas" da Educação Infantil (79 unidades, 4.468
   * linhas), e é exatamente o que a SME ditou:
   *
   *   ETAPA x - PARCIAL ........ 25 aulas (19 Magistério II, 2 Arte,
   *                              2 Ed. Física, 2 Inglês) — 336 salas, 100%
   *   ETAPA x - INTEGRAL - M ... as mesmas 25 ................ 81 salas, 100%
   *   ETAPA x - INTEGRAL - ALM/RLX  5 Prática Relaxamento
   *                              + 5 Vivência Alimentação = 10 . 81, 100%
   *   ETAPA x - INTEGRAL - T ... 19 Magistério II
   *                              + 1 Vivência Ser e Conviver = 20 . 81, 100%
   *   CICLO x (bercário/maternal) 28 por turno, sem intermediário
   *
   * 🚫 POR ISSO NÃO HÁ TABELA DE QUADRO AQUI. Uma escrita à mão seria uma
   * segunda verdade: ela divergiria da base na primeira escola que lançasse
   * diferente, e a grade passaria a mostrar aula que a atribuição não tem (ou
   * a esconder a que tem) sem nada acusar. Uma versão deste arquivo chegou a
   * ter essa tabela, escrita antes de o relatório da Infantil estar em mãos,
   * sobre a premissa (falsa) de que a base não trazia o intermediário.
   *
   * O que FALTAVA era outra coisa, e são duas:
   *
   * ⚠️ (1) O INTERMEDIÁRIO É UMA FAIXA DO DIA, e a base o declara no campo
   * PERÍODO, com o valor `INTERVALO 1`. `periodoCanon` só conhece M, T, N e I,
   * então ele voltava como a string colapsada `INTERVALO1`: uma faixa de nome
   * ilegível e — pior — ORDENADA ANTES DA MANHÃ, porque a ordenação era por
   * `'MTNI'.indexOf`, que devolve -1 para o que não conhece. A grade da turma
   * integral saía com o almoço no alto do dia.
   *
   * ⚠️ (2) CADA FAIXA TEM O PRÓPRIO TAMANHO: 25/5 = 5 aulas de manhã, 10/5 = 2
   * no intermediário e 20/5 = 4 à tarde. Com um tamanho só para a escola
   * inteira (o antigo `max(6, …)`), o dia da integral saía com 6 posições em
   * toda faixa — 35 horários vazios espalhados no meio do dia da turma.
   * =================================================================== */
  const FAIXA_NOME = { M: 'Manhã', J: 'Intermediário', T: 'Tarde',
                       N: 'Noite', I: 'Integral' };

  /* O período da base vira faixa do dia. 🚫 Não resolva isso dentro do
   * `periodoCanon` do `turmas-rede.js`: lá o período é o TURNO do professor
   * e da turma, lido por nove telas, e 'INTERVALO 1' não é um turno — é um
   * pedaço do dia da turma integral. A faixa é noção desta tela. */
  function faixaDoPeriodo(bruto, TR) {
    const c = TR.periodoCanon(bruto) || 'M';
    if (/^INTERVALO/.test(c) || /^INTERV/.test(c)) return 'J';
    return c;
  }

  /* ⚠️ A EXPECTATIVA DA SME ENTRA COMO CONFERÊNCIA, nunca como fonte: se a
   * base de uma unidade divergir destes números, a grade sai com o que a base
   * tem (ela é a verdade da atribuição) e a tela DIZ quais turmas divergiram.
   * Lançamento incompleto é a causa mais provável, e ele precisa ser visível:
   * uma Etapa integral que chega com 24 aulas de manhã monta uma grade
   * plausível com um horário vago que ninguém sabe explicar. */
  const ETAPAS_ESPERADO = { parcial: { M: 25, T: 25, N: 25 },
                            integral: { M: 25, J: 10, T: 20 } };

  /* ===================================================================
   * O DIA DA TURMA DE PEB I DE 28 AULAS — 6, 5, 6, 5 e 6
   *
   * Regra da SME (2026-12-08): "a distribuição correta é 6 na segunda, 5 na
   * terça, 6 na quarta, 5 na quinta, 6 na sexta". Vale para a turma cuja
   * regência é Magistério I (PEB I — os Ciclos) e que tem 28 aulas no turno.
   * Antes, a turma recebia 6 posições em todo dia (30 horários) e as 2 que
   * sobravam caíam onde o sorteio as deixasse — inclusive as duas no mesmo
   * dia, que ficava com 4 aulas.
   * ⚠️ É o DIA da turma, não um custo: a 6ª aula de terça e de quinta
   * simplesmente não existe para ela, como a 6ª da Etapa de 25 aulas. Com
   * 28 aulas em 28 horários a turma fica saturada e a distribuição sai
   * exata, sem o solver poder escolher outra.
   * ⚠️ O vago é a ÚLTIMA aula de terça e de quinta (a turma sai mais cedo):
   * horário vago no meio do turno da turma já é proibido.
   * ⚠️ Com o "Aulas por dia" forçado nos ajustes finos ela NÃO vale: aquilo
   * é folga dada à mão para a grade fechar.
   * =================================================================== */
  const DIA_PEB_I_28 = [6, 5, 6, 5, 6];
  /* Magistério I, e não o II (que contém "MAGISTERIO I" no texto) */
  const ehPebI = d => /MAGISTERIO\s*(I|1)(?![I0-9])/.test(semAcento(d));

  /* As linhas de `turmas` de UMA unidade viram registros de aula. Devolve
   * também o que ficou FORA, contado por motivo: linha que some sem ninguém
   * saber por quê é o defeito que este projeto mais evita. */
  function registrosDaUnidade(linhas, opcoes) {
    const { TR, AT } = regras();
    const o = opcoes || {};
    const fora = { naoEhTurma: 0, semCarga: 0, semLetra: 0 };
    const FORA = foraDaGrade(TR);
    const regs = [];
    for (const l of linhas) {
      const cls = TR.classificarAno(l.ano_escolar);
      if (FORA.indexOf(cls.seg) >= 0) { fora.naoEhTurma++; continue; }
      const carga = Math.round(Number(l.carga_horaria) || 0);
      if (carga <= 0) { fora.semCarga++; continue; }
      const letra = String(l.letra_turma || '').trim();
      if (!letra) { fora.semLetra++; continue; }
      /* ⚠️ A FAIXA DO DIA, não o turno cru: é ela que separa o intermediário
       * da Etapa integral (período `INTERVALO 1` na base) da manhã e da
       * tarde. Ver o bloco "AS FAIXAS DO DIA" acima. */
      const turno = faixaDoPeriodo(l.periodo, TR);
      const disc = TR.nomeDisc ? TR.nomeDisc(l.descricao_disciplina) : l.descricao_disciplina;
      regs.push({
        turno,
        /* ⚠️ O `ano` de `classificarAno` já vem SEM o sufixo de faixa
         * ("ETAPA II - INTEGRAL - M" e "… - ALM/RLX" são os dois 'Etapa II'),
         * então as três pontas do dia da integral viram três turmas da MESMA
         * sala, uma por faixa — que é como a escola lê o dia dela. */
        turma: (cls.ano + ' ' + letra + (l.periodo ? ' ' + turno : '')).trim(),
        segmento: CHAVES_F1.indexOf(cls.seg) >= 0 ? 'F1' : 'F2',
        disciplina: disc,
        carga,
        prof: profDaLinha(l, AT),
        nome: o.comNome ? nomeDaLinha(l, AT) : null,
        etapa: cls.seg === 'Etapas',
        infantil: cls.seg === 'Etapas' || cls.seg === 'Ciclos',
        integral: TR.colapsar(l.ano_escolar).indexOf('INTEGRAL') >= 0
      });
    }
    return { regs, fora };
  }

  /* A conferência das Etapas contra a expectativa da SME (ver
   * `ETAPAS_ESPERADO`). Devolve uma lista de divergências, vazia no caso
   * normal. ⚠️ Ela NÃO corrige nada: a base manda, e a tela avisa. */
  function conferirEtapas(regs) {
    const porTurma = new Map();
    for (const r of regs) {
      if (!r.etapa) continue;
      const t = porTurma.get(r.turma)
        || { turma: r.turma, turno: r.turno, integral: r.integral, aulas: 0 };
      t.aulas += r.carga;
      if (r.integral) t.integral = true;
      porTurma.set(r.turma, t);
    }
    const fora = [];
    for (const t of porTurma.values()) {
      const esp = (t.integral ? ETAPAS_ESPERADO.integral : ETAPAS_ESPERADO.parcial)[t.turno];
      if (esp === undefined || t.aulas === esp) continue;
      fora.push({ turma: t.turma, faixa: t.turno, aulas: t.aulas, esperado: esp });
    }
    return fora;
  }

  function escolaDeRegistros(regs, posicoesPorDia) {
    /* ⚠️ OS TURNOS DA ESCOLA SÃO GRADES PARALELAS, e isto decide o veredicto.
     * A José Delibo tem 10 turmas de manhã e 10 de tarde: tratadas como um
     * turno só, a semana tem 30 horários e um professor com 32 aulas sai
     * "impossível" — quando ele cabe folgado em 19 de manhã mais 13 de tarde.
     * Medido em 2026-11-30, com o relatório real: 0 de 1 escola antes, grade
     * válida depois. 🚫 Não junte os turnos num só, e 🚫 não rode um turno por
     * vez em processos separados: é justamente o professor que atravessa o
     * almoço que precisa ser conciliado, e ele existe nas duas grades. */
    const turnos = [...new Set(regs.map(r => r.turno))].sort((a, b) => ordTurno(a) - ordTurno(b));
    /* ⚠️ O TAMANHO DO DIA É MEDIDO POR FAIXA, pelo quadro da maior turma
     * dela: a manhã da Etapa pede 25/5 = 5 aulas, o intermediário 10/5 = 2 e
     * a tarde 20/5 = 4. Um único número para a escola inteira não consegue
     * dizer isso — ou a tarde da integral sai com 5 horários e um vazio
     * flutuando no meio, ou a manhã não cabe.
     * ⚠️ `posicoesPorDia` passado de fora FORÇA o mesmo tamanho em todas as
     * faixas: é o "Aulas por dia" dos ajustes finos, que existe para dar
     * folga à mão quando a grade não fecha. 🚫 Não o torne o caminho normal:
     * folga em faixa que não precisa dela é horário vazio no meio do dia da
     * turma. */
    const nD = DIAS.length;
    const aulasPorTurma = {}, turnoDaTurma = {};
    for (const r of regs) {
      aulasPorTurma[r.turma] = (aulasPorTurma[r.turma] || 0) + r.carga;
      turnoDaTurma[r.turma] = r.turno;
    }
    const posPorTurno = {};
    for (const tn of turnos) posPorTurno[tn] = 1;
    for (const id of Object.keys(aulasPorTurma)) {
      const tn = turnoDaTurma[id];
      posPorTurno[tn] = Math.max(posPorTurno[tn], Math.ceil(aulasPorTurma[id] / nD));
    }
    if (posicoesPorDia > 0) for (const tn of turnos) posPorTurno[tn] = posicoesPorDia;
    const PD = Math.max(1, ...Object.values(posPorTurno));
    const matriz = criarMatriz(PD, undefined, Math.ceil(PD / 2), turnos, posPorTurno);
    const turmas = [...new Set(regs.map(r => r.turma))].sort().map(id => {
      const r0 = regs.find(r => r.turma === id) || {};
      const tn = r0.turno || turnos[0];
      /* ⚠️ O DIA DA TURMA é o quadro DELA, não o da faixa: a faixa é o relógio
       * compartilhado (ela fica com a maior turma), e a turma menor termina
       * antes. Forçado de fora, o "Aulas por dia" vale para todas. */
      const np = posicoesPorDia > 0 ? posicoesPorDia
        : Math.max(1, Math.min(posPorTurno[tn], Math.ceil((aulasPorTurma[id] || 0) / nD)));
      /* ⚠️ `segmento` é F1/F2 porque é ASSIM que o solver decide a regra do
       * especialista; o RÓTULO da tela é outra coisa: Ciclos e Etapas são
       * Educação Infantil, e chamá-los de "anos iniciais" é dizer à escola
       * que a grade é de outra etapa de ensino. */
      return { id, ano: 0, turno: tn, posicoes: np, infantil: !!r0.infantil,
               segmento: r0.segmento || 'F2', quadro: {} };
    });
    for (const r of regs) {
      const t = turmas.find(x => x.id === r.turma);
      t.quadro[r.disciplina] = (t.quadro[r.disciplina] || 0) + r.carga;
    }
    /* o dia de 6, 5, 6, 5 e 6 da turma de PEB I de 28 aulas (ver DIA_PEB_I_28) */
    if (!(posicoesPorDia > 0) && nD === DIA_PEB_I_28.length) {
      for (const t of turmas) {
        if ((aulasPorTurma[t.id] || 0) !== 28) continue;
        if (!Object.keys(t.quadro).some(ehPebI)) continue;
        if (t.posicoes < Math.max(...DIA_PEB_I_28)) continue;
        t.porDia = DIA_PEB_I_28.slice();
      }
    }
    /* ⚠️ QUEM É O REGENTE tem de ser reconhecido aqui, e isso não é detalhe.
     * O regente da turma é isento do teto de duas aulas por dia e da proibição
     * de três seguidas — ele tem 19 a 28 aulas naquela sala. Marcando todo
     * mundo como não-regente, a regência de 19 aulas cai no teto de 2/dia, que
     * dá no máximo 10 na semana: a grade fica IMPOSSÍVEL e o solver só diz
     * "não achei". Medido em 2026-11-30, num relatório fabricado: 0 de 2
     * escolas fecharam, sem erro nenhum.
     * Quem é regência é a disciplina de MAGISTÉRIO — a mesma noção que o
     * Resumo por Segmento usa para dizer que a turma de Ciclos, Etapas e
     * Fund I só existe com a linha de regência. */
    const turmaDoRegente = new Map();
    for (const r of regs) {
      if (r.prof && regDeRegencia(r) && !turmaDoRegente.has(r.prof)) {
        turmaDoRegente.set(r.prof, r.turma);
      }
    }
    /* ⚠️ A turma declara a REGÊNCIA dela, com ou sem professor na sala. É o
     * que mantém as 19 aulas fora do teto de espalhamento quando o regente
     * está afastado e ninguém assumiu — o caso do 4º B da tarde na José
     * Delibo (2026-11-30). 🚫 Não deduza a regência pela pessoa: a pessoa
     * pode não existir, e a turma continua precisando daquelas aulas juntas. */
    for (const t of turmas) {
      const r = regs.find(x => x.turma === t.id && regDeRegencia(x));
      if (r) t.regencia = r.disciplina;
    }
    const ids = [...new Set(regs.map(r => r.prof).filter(Boolean))];
    const nomes = new Map();
    for (const r of regs) if (r.prof && r.nome && !nomes.has(r.prof)) nomes.set(r.prof, r.nome);
    const professores = ids.map(id => ({
      id, nome: nomes.get(id) || id, cargo: '—', disciplinas: [],
      turmaFixa: turmaDoRegente.get(id) || null,
      ehRegente: turmaDoRegente.has(id),
      disponivel: null
    }));
    const aulas = [];
    for (const r of regs) for (let i = 0; i < r.carga; i++) {
      aulas.push({ id: aulas.length, turma: r.turma, segmento: r.segmento,
                   disciplina: r.disciplina, prof: r.prof, exigeRecurso: null });
    }
    for (const p of professores) p.jornadaNaEscola = aulas.filter(a => a.prof === p.id).length;
    return { matriz, turmas, professores, aulas, recursos: [],
             semDono: aulas.filter(a => !a.prof).length, especialistaF1: [] };
  }

  function posicoesPara(regs) {
    const porTurma = {};
    for (const r of regs) porTurma[r.turma] = (porTurma[r.turma] || 0) + r.carga;
    const maior = Math.max(0, ...Object.values(porTurma));
    return Math.max(6, Math.ceil(maior / 5));
  }

  /* A escola a partir de REGISTROS prontos (turma, turno, disciplina, carga,
   * professor), sem a base do GPR: é o caminho da planilha das escolas
   * particulares. O tamanho de cada faixa vai junto, como no caminho das
   * linhas. */
  function escolaDeRegistrosCompleta(regs, opcoes) {
    const o = opcoes || {};
    const escola = escolaDeRegistros(regs, o.posicoesPorDia || 0);
    escola.fora = o.fora || {};
    escola.etapas = [];
    escola.posicoesPorDia = escola.matriz.posicoesPorDia;
    escola.posicoesPorTurno = {};
    for (const tn of escola.matriz.turnos) escola.posicoesPorTurno[tn] = escola.matriz.posicoesDoTurno(tn);
    return escola;
  }

  /* O caminho inteiro, para quem só tem as linhas de uma unidade. */
  function escolaDeLinhas(linhas, opcoes) {
    const o = opcoes || {};
    const { regs, fora } = registrosDaUnidade(linhas, o);
    const escola = escolaDeRegistros(regs, o.posicoesPorDia || 0);
    escola.fora = fora;
    escola.etapas = conferirEtapas(regs);
    if (escola.etapas.length) {
      escola.avisoEtapas = escola.etapas.map(x =>
        `${x.turma} (${FAIXA_NOME[x.faixa] || x.faixa}) veio com ${x.aulas} aula(s), `
        + `e o quadro da Educação Infantil são ${x.esperado}`).join('; ')
        + '. A grade usa o que a base tem — confira o lançamento no GPR.';
    }
    escola.posicoesPorDia = escola.matriz.posicoesPorDia;
    escola.posicoesPorTurno = {};
    for (const tn of escola.matriz.turnos) escola.posicoesPorTurno[tn] = escola.matriz.posicoesDoTurno(tn);
    return escola;
  }

  /* ───────────── disponibilidade do professor ─────────────
   *
   * ⚠️ Este dado NÃO EXISTE em lugar nenhum do sistema: o GPR diz quantas
   * aulas o professor tem e em que turma, nunca em que horário ele pode vir.
   * Quem o informa é a escola, na própria tela, e é por isso que
   * `escolaDeRegistros` nasce com `disponivel: null` (todos podem sempre):
   * sem marcação, a disponibilidade não restringe nada.
   *
   * ⚠️ TRÊS NÍVEIS, nunca dois (decisão da SME em 2026-11-29):
   *   `proibido` → `p.disponivel`, restrição DURA no solver;
   *   `evitar`   → `p.evitar`, CUSTO (`evitarProf`), não barreira;
   *   `livre`    → nada.
   * 🚫 Não transforme "evitar" em dura "porque é quase a mesma coisa": é a
   * diferença entre a grade existir com um incômodo e não existir.
   *
   * ⚠️ A marcação é POR ESCOLA, não do professor (mesma decisão): a chave é
   * (unidade, professor). "De quarta ele está disponível para a escola A,
   * porque é mais perto de onde ele está, e não para a escola B." Quem guarda
   * é quem chama; aqui só se aplica.
   *
   * `marcacoes` é `{ <id do professor>: ['livre'|'evitar'|'proibido', …] }`,
   * uma posição por slot da matriz, na ordem dela. Lista de outro tamanho é
   * IGNORADA, com o motivo em `escola.avisoDisponibilidade` — é o que
   * acontece quando a escola muda de 6 para 7 aulas por dia depois de alguém
   * marcar, e aplicar uma lista deslocada proibiria horários ao acaso.
   * 🚫 Não "ajuste" a lista cortando ou completando: o certo é a pessoa
   * remarcar, sabendo que a matriz mudou. */
  function aplicarDisponibilidade(escola, marcacoes) {
    if (!marcacoes) return escola;
    const S = escola.matriz.slots;
    const m = escola.matriz;
    const reais = m.slotsDoTurno && (m.turnos || []).length
      ? [...new Set([].concat(...m.turnos.map(tn => m.slotsDoTurno(tn))))].sort((a, b) => a - b)
      : Array.from({ length: S }, (_, s) => s);
    const ignorados = [];
    for (const p of escola.professores) {
      const m = marcacoes[p.id];
      if (!m) continue;
      if (!Array.isArray(m) || m.length !== S) { ignorados.push(p.id); continue; }
      const proibido = new Set(), evitar = new Set();
      for (let s = 0; s < S; s++) {
        if (m[s] === 'proibido') proibido.add(s);
        else if (m[s] === 'evitar') evitar.add(s);
      }
      /* ⚠️ `disponivel` é o COMPLEMENTO do proibido, e `null` quando nada foi
       * proibido: o solver e o verificador leem `null` como "pode sempre", e
       * um Set com todos os slots custaria memória e tempo à toa.
       * ⚠️ O complemento é sobre os horários QUE EXISTEM: com faixas de
       * tamanhos diferentes, a posição que não existe entraria como
       * disponível e o verificador diria que a carga cabe onde não há
       * horário — aprovar o impossível é o pior desfecho dele. */
      p.disponivel = proibido.size
        ? new Set(reais.filter(s => !proibido.has(s))) : null;
      p.evitar = evitar.size ? evitar : null;
    }
    if (ignorados.length) {
      escola.avisoDisponibilidade = `A marcação de ${ignorados.length} professor(es) foi ` +
        `ignorada: ela foi feita para uma matriz de outro tamanho. Remarque a ` +
        `disponibilidade deles.`;
    }
    return escola;
  }

  /* ───────────── o professor em OUTRA escola (desde 2026-12-04) ─────────────
   *
   * Pedido da SME: quando uma escola CONFIRMA o horário, as aulas dela
   * passam a ocupar a agenda de cada professor, e a outra escola que tem o
   * mesmo professor já abre a tela vendo esses horários bloqueados, com o
   * nome da escola. Isto NÃO contraria a decisão de 29/11 ("a
   * disponibilidade é por escola"): o que atravessa é um FATO — ele estará
   * lá —, nunca a preferência que a outra escola marcou.
   *
   * ⚠️ A IDENTIDADE é o CÓDIGO do professor (decisão da SME no mesmo dia):
   * dois códigos são duas pessoas, mesmo quando é a mesma pessoa em dois
   * cargos. A base não traz identificador de pessoa, e juntar pelo nome erra
   * calado.
   *
   * ⚠️ O horário viaja entre escolas como (dia, faixa, aula), NUNCA como
   * slot: o slot é `período × PD + posição` da matriz DE CADA escola, e duas
   * escolas com faixas ou números de aulas diferentes dão números diferentes
   * à mesma "segunda, 3ª aula da manhã". A premissa, aceita pela SME, é que a
   * 3ª aula da manhã é o mesmo horário nas duas. O DESLOCAMENTO entre elas
   * (a aula de trânsito, desde 2026-12-05) é de `aplicarDeslocamento`.
   *
   * As duas conversões servem à matriz VIVA (com métodos, no Worker e no
   * Node) e à matriz que chega à tela como DADO (só com `posicoesPorTurno`). */
  function posDaFaixaM(m, tn) {
    if (typeof m.posicoesDoTurno === 'function') return m.posicoesDoTurno(tn);
    return (m.posicoesPorTurno && m.posicoesPorTurno[tn]) || m.posicoesPorDia;
  }
  function slotParaHorario(m, s) {
    const nd = m.nDias || m.dias.length, PD = m.posicoesPorDia;
    const per = Math.floor(s / PD);
    return { dia: per % nd, faixa: m.turnos[Math.floor(per / nd)], aula: (s % PD) + 1 };
  }
  /* -1 quando a escola não tem aquela faixa, ou a faixa dela é mais curta:
   * nesse caso não há horário seu que possa colidir. */
  function horarioParaSlot(m, h) {
    const nd = m.nDias || m.dias.length, PD = m.posicoesPorDia;
    const t = m.turnos.indexOf(h.faixa);
    if (t < 0 || !(h.dia >= 0 && h.dia < nd)) return -1;
    if (!(h.aula >= 1 && h.aula <= posDaFaixaM(m, h.faixa))) return -1;
    return (t * nd + h.dia) * PD + (h.aula - 1);
  }

  /* `lista` é `[{ prof: 'P123', dia, faixa, aula, unidade }]`, como a tela a
   * recebe do banco. Cada horário vira PROIBIDO para aquele professor —
   * restrição dura, a mesma da disponibilidade — e fica anotado em
   * `p.foraEscola` (slot → unidade), que é de onde a auditoria tira o nome
   * da escola para marcar a célula.
   * ⚠️ Ela entra DEPOIS de `aplicarDisponibilidade` e ANTES do verificador,
   * pelo mesmo motivo da disponibilidade: o verificador conta os horários
   * que sobraram, e aplicar depois faria ele aprovar o que o solver não
   * consegue. */
  function aplicarOcupacaoExterna(escola, lista) {
    if (!Array.isArray(lista) || !lista.length) return escola;
    const m = escola.matriz;
    const reais = m.slotsDoTurno && (m.turnos || []).length
      ? [...new Set([].concat(...m.turnos.map(tn => m.slotsDoTurno(tn))))]
      : Array.from({ length: m.slots }, (_, s) => s);
    const porProf = new Map(escola.professores.map(p => [p.id, p]));
    let horarios = 0;
    const tocados = new Set();
    for (const h of lista) {
      const p = porProf.get(h.prof);
      if (!p) continue;
      /* a lista CRUA vai junto, inclusive o horário que esta escola não tem
       * (outra faixa): é ele que diz a ORDEM do dia para a regra do "vai e
       * volta" (ver `aplicarDeslocamento`) */
      registrarFora(escola, h, true);
      const s = horarioParaSlot(m, h);
      if (s < 0) continue;
      if (!p.foraEscola) p.foraEscola = {};
      if (p.foraEscola[s]) continue;
      p.foraEscola[s] = h.unidade || 'outra unidade';
      if (!p.disponivel) p.disponivel = new Set(reais);
      p.disponivel.delete(s);
      /* o que estava só "evitar" passa a proibido: o fato vence a preferência */
      if (p.evitar) p.evitar.delete(s);
      horarios++; tocados.add(p.id);
    }
    escola.ocupacaoExterna = { professores: tocados.size, horarios };
    return escola;
  }

  /* ⚠️ A SUGESTÃO de outra unidade (a rodada da Secretaria, desde
   * 2026-12-05) NÃO é fato: ninguém confirmou. Decisão da SME: quando a
   * escola gera de novo, o horário em que o professor foi SUGERIDO para
   * outra unidade conta como "prefere não" — custo, não barreira. Assim a
   * coerência que a rodada conseguiu tende a ficar, sem travar ninguém por
   * causa de uma sugestão. `lista` tem o mesmo formato da ocupação externa.
   * ⚠️ Entra DEPOIS de `aplicarOcupacaoExterna`: horário que já é proibido
   * (disponibilidade ou outra escola que CONFIRMOU) continua proibido, e o
   * "prefere não" não o enfraquece. Fica anotado em `p.sugeridaOutra`
   * (slot → unidade), que a auditoria usa para dizer o nome da escola. */
  function aplicarOcupacaoSugerida(escola, lista) {
    if (!Array.isArray(lista) || !lista.length) return escola;
    const m = escola.matriz;
    const porProf = new Map(escola.professores.map(p => [p.id, p]));
    let horarios = 0;
    const tocados = new Set();
    for (const h of lista) {
      const p = porProf.get(h.prof);
      if (!p) continue;
      registrarFora(escola, h, false);
      const s = horarioParaSlot(m, h);
      if (s < 0) continue;
      if (p.disponivel && !p.disponivel.has(s)) continue;   // já é proibido
      if (!p.sugeridaOutra) p.sugeridaOutra = {};
      if (p.sugeridaOutra[s]) continue;
      p.sugeridaOutra[s] = h.unidade || 'outra unidade';
      if (!p.evitar) p.evitar = new Set();
      p.evitar.add(s);
      horarios++; tocados.add(p.id);
    }
    escola.ocupacaoSugerida = { professores: tocados.size, horarios };
    return escola;
  }


  function registrarFora(escola, h, duro) {
    if (!escola._foraLista) escola._foraLista = [];
    escola._foraLista.push({ prof: h.prof, dia: h.dia, faixa: h.faixa, aula: h.aula,
                             unidade: h.unidade || 'outra unidade', duro,
                             recreio: h.recreio });
  }

  /* ===================================================================
   * O DESLOCAMENTO ENTRE UNIDADES — a aula de trânsito e o "vai e volta"
   * (regra da SME, 2026-12-05; substitui a premissa de 2026-12-04 de que
   * não havia folga de deslocamento):
   *
   *   1. TRÂNSITO. Deu a 1ª aula na escola A, não pode dar a 2ª na B: pode
   *      a 3ª. Entre aulas em unidades diferentes no mesmo dia fica UMA
   *      aula vaga — a "aula de trânsito". O RECREIO serve de trânsito (a
   *      3ª na A e a 4ª na B, com o recreio entre elas, pode) — e vale o
   *      recreio de QUALQUER UMA das duas escolas (decisão da SME em
   *      2026-12-14: cada escola tem o recreio no meio do SEU maior turno, e
   *      com a conta só pelo recreio daqui as duas discordavam sobre a mesma
   *      troca de escola: a Dercy aceitava, a Alfeu acusava) —, e o ALMOÇO
   *      também: a troca de faixa do dia (manhã → tarde) nunca exige aula
   *      vaga.
   *   2. NADA DE VAI E VOLTA, no DIA INTEIRO (atravessando o almoço): A, B
   *      e de novo A não pode. Cada unidade aparece num bloco só no dia do
   *      professor.
   *
   * Do lado DESTA escola isso vira três coisas:
   *   - o horário vizinho ao que ele tem na outra unidade, sem recreio nem
   *     almoço no meio, é PROIBIDO aqui (`tipo: 'transito'`);
   *   - o horário entre duas aulas DA MESMA outra unidade é PROIBIDO aqui
   *     (`tipo: 'volta'`): ele iria de B para cá e voltaria a B;
   *   - as aulas daqui no dia têm de cair todas no MESMO intervalo entre as
   *     aulas de fora (todas antes, todas depois, ou todas no meio) — isso
   *     depende de onde as aulas daqui caem, então não é proibição de
   *     horário: é uma regra da GRADE, cobrada pelo solver e contada pela
   *     auditoria (`grupos`, o "vai e volta" de A → B → A).
   *
   * A ordem do dia é a das faixas (`ORDEM_TURNO`: manhã, intermediário,
   * tarde, noite) e, dentro dela, a da aula. A chave é calculada pela FAIXA
   * e não pelo slot, porque o horário de fora pode estar numa faixa que
   * esta escola nem tem — e ele ainda decide o que vem antes e depois.
   *
   * ⚠️ O que é DURO e o que é custo segue a origem: o que a outra unidade
   * CONFIRMOU (e, na rodada da Secretaria, o que a mesma rodada já pôs nas
   * unidades anteriores) gera regra dura; a SUGESTÃO de outra unidade gera
   * só "prefere não", a mesma régua do próprio horário sugerido.
   * 🚫 Não leve isso para a disponibilidade marcada pela escola: ela é
   * preferência da escola, e o deslocamento é fato da agenda do professor.
   * =================================================================== */
  const chaveDoHorario = (faixa, aula) => ordTurno(faixa) * 100 + aula;

  /* PURA, e funciona com a matriz VIVA (Worker) e com a matriz como DADO
   * (tela): a tela desenha o "trânsito" na grade do professor com a MESMA
   * conta que o solver usa. `lista`: [{prof, dia, faixa, aula, unidade,
   * duro, recreio}] — `recreio` é a aula depois da qual fica o recreio da
   * OUTRA escola (vem do banco com a ocupação; sem ele vale só o daqui). Devolve Map(prof → { marcas: Map(slot → {tipo, unidade, duro}),
   * grupos: [{duro, dia, fora: [{k, unidade}], slots: [{s, g}]}] }). */
  function calcularDeslocamento(m, lista) {
    const out = new Map();
    if (!Array.isArray(lista) || !lista.length) return out;
    const nd = m.nDias || m.dias.length, PD = m.posicoesPorDia;
    const recreio = m.recreioApos;
    /* os horários QUE EXISTEM nesta escola, por dia de calendário */
    const locais = Array.from({ length: nd }, () => []);
    (m.turnos || ['M']).forEach((tn, t) => {
      const np = posDaFaixaM(m, tn);
      for (let d = 0; d < nd; d++) for (let i = 0; i < np; i++)
        locais[d].push({ s: (t * nd + d) * PD + i, k: chaveDoHorario(tn, i + 1) });
    });
    const porGrupo = new Map();
    for (const h of lista) {
      if (!h || h.prof == null || !(h.dia >= 0 && h.dia < nd) || !(h.aula >= 1)) continue;
      const g = h.prof + '|' + h.dia;
      if (!porGrupo.has(g)) porGrupo.set(g, { prof: h.prof, dia: h.dia, itens: [] });
      porGrupo.get(g).itens.push(h);
    }
    for (const { prof, dia, itens } of porGrupo.values()) {
      if (!out.has(prof)) out.set(prof, { marcas: new Map(), grupos: [] });
      const R = out.get(prof);
      const temSug = itens.some(h => !h.duro);
      /* primeiro o DURO, depois o suave (que enxerga tudo: confirmado +
       * sugerido); marca dura nunca é rebaixada pela suave */
      for (const duro of [true, false]) {
        if (!duro && !temSug) continue;
        const fora = itens.filter(h => !duro || h.duro);
        if (!fora.length) continue;
        const ocup = new Map();
        for (const h of fora) {
          const k = chaveDoHorario(h.faixa, h.aula);
          if (!ocup.has(k)) ocup.set(k, h.unidade);
        }
        const marcar = (s, tipo, unidade) => {
          if (s < 0 || R.marcas.has(s)) return;
          R.marcas.set(s, { tipo, unidade, duro });
        };
        /* 1. a aula de trânsito: o vizinho imediato, na mesma faixa, sem o
         * recreio no meio (a fronteira entre a aula `a` e a `a+1` é o
         * recreio quando `a === recreioApos`). ⚠️ O recreio de QUALQUER UMA
         * das duas escolas serve: o daqui ou o da outra (`h.recreio`). */
        for (const h of fora) for (const viz of [h.aula - 1, h.aula + 1]) {
          if (viz < 1) continue;
          const fronteira = Math.min(h.aula, viz);
          if (fronteira === recreio) continue;
          if (Number.isInteger(h.recreio) && h.recreio >= 1 && fronteira === h.recreio) continue;
          if (ocup.has(chaveDoHorario(h.faixa, viz))) continue;
          marcar(horarioParaSlot(m, { dia, faixa: h.faixa, aula: viz }), 'transito', h.unidade);
        }
        /* 2. entre duas aulas da MESMA outra unidade: B → aqui → B */
        const faixaUni = new Map();
        for (const [k, u] of ocup) {
          const f = faixaUni.get(u);
          if (!f) faixaUni.set(u, [k, k]);
          else { if (k < f[0]) f[0] = k; if (k > f[1]) f[1] = k; }
        }
        for (const l of locais[dia]) {
          if (ocup.has(l.k)) continue;
          for (const [u, [a, b]] of faixaUni) if (l.k > a && l.k < b) { marcar(l.s, 'volta', u); break; }
        }
        /* 3. o intervalo entre as aulas de fora em que cada horário daqui
         * cai: as aulas daqui no dia têm de ficar todas no MESMO intervalo */
        const chaves = [...ocup.keys()].sort((x, y) => x - y);
        const slots = [];
        for (const l of locais[dia]) {
          if (ocup.has(l.k)) continue;
          let g = 0;
          while (g < chaves.length && chaves[g] < l.k) g++;
          slots.push({ s: l.s, g });
        }
        R.grupos.push({ duro, dia, fora: chaves.map(k => ({ k, unidade: ocup.get(k) })), slots });
      }
    }
    return out;
  }

  /* Aplica o deslocamento na escola montada: o trânsito e a volta DUROS
   * saem da disponibilidade (como a própria aula de fora), os SUGERIDOS
   * entram no "prefere não", e os grupos do "vai e volta" ficam em
   * `p.vaiVolta` para o solver e a auditoria. Entra DEPOIS das duas
   * ocupações e ANTES do verificador, pelo motivo de sempre: o verificador
   * conta os horários que sobraram. */
  function aplicarDeslocamento(escola) {
    const lista = escola._foraLista;
    if (!lista || !lista.length) return escola;
    const m = escola.matriz;
    const reais = [...new Set([].concat(...(m.turnos || ['M']).map(tn => m.slotsDoTurno(tn))))];
    const porProf = new Map(escola.professores.map(p => [p.id, p]));
    const calc = calcularDeslocamento(m, lista);
    let transito = 0, volta = 0;
    for (const [id, R] of calc) {
      const p = porProf.get(id);
      if (!p) continue;
      for (const [s, x] of R.marcas) {
        if (p.foraEscola && p.foraEscola[s]) continue;      // lá ele tem aula: já é proibido
        if (x.duro) {
          if (!p.deslocamento) p.deslocamento = {};
          p.deslocamento[s] = { tipo: x.tipo, unidade: x.unidade };
          if (!p.disponivel) p.disponivel = new Set(reais);
          if (p.disponivel.has(s)) { p.disponivel.delete(s); x.tipo === 'transito' ? transito++ : volta++; }
          if (p.evitar) p.evitar.delete(s);
        } else {
          if (p.disponivel && !p.disponivel.has(s)) continue;
          if (p.sugeridaOutra && p.sugeridaOutra[s]) continue;
          if (!p.deslocamentoSug) p.deslocamentoSug = {};
          p.deslocamentoSug[s] = { tipo: x.tipo, unidade: x.unidade };
          if (!p.evitar) p.evitar = new Set();
          p.evitar.add(s);
        }
      }
      /* só interessa o grupo com horário daqui dos dois lados de alguma
       * aula de fora; o resto não tem como ir e voltar */
      const gs = R.grupos.filter(g => new Set(g.slots.map(x => x.g)).size > 1);
      if (gs.length) p.vaiVolta = gs;
    }
    escola.deslocamento = { transito, volta };
    return escola;
  }

  /* ⚠️ AS UNIDADES ENVOLVIDAS num problema da grade, para o "Rodar de novo"
   * da rodada da Secretaria: as que a conferência nomeia (choque, trânsito,
   * vai e volta) E as que seguram a agenda de qualquer professor marcado
   * nela (relato da SME em 2026-12-13: a Domingos Angerami fechou a semana
   * de um professor com trânsito e "volta", e na Roberto Afonso Pontes o
   * conflito saiu DAQUI — duas turmas ao mesmo tempo —, sem nome de outra
   * unidade). `sugeridas` = a ocupação que a MESMA rodada pôs nas outras
   * unidades ({prof, unidade}); a confirmada não entra, porque a rodada não
   * a refaz. Devolve os nomes como vieram, sem repetir. */
  function envolvidasNoProblema(onde, professores, sugeridas) {
    const out = new Set(), profs = new Set();
    for (const o of onde || []) {
      if (o.unidade) out.add(o.unidade);
      const p = o.prof != null && professores ? professores[o.prof] : null;
      if (p && p.id) profs.add(p.id);
    }
    for (const x of sugeridas || []) if (x && profs.has(x.prof) && x.unidade) out.add(x.unidade);
    return [...out];
  }

  const API = { usarRegras, envolvidasNoProblema, criarMatriz, foraDaGrade, CHAVES_F1, ETAPAS_ESPERADO, DIA_PEB_I_28, FAIXA_NOME, ORDEM_TURNO, faixaDoPeriodo, conferirEtapas, registrosDaUnidade, escolaDeRegistros, escolaDeLinhas,
                posicoesPara, profDaLinha, nomeDaLinha, ehRegencia, escolaDeRegistrosCompleta, FORA_RESERVA,
                aplicarDisponibilidade, slotParaHorario, horarioParaSlot,
                aplicarOcupacaoExterna, aplicarOcupacaoSugerida,
                calcularDeslocamento, aplicarDeslocamento, chaveDoHorario };
  raiz.MapaHorario = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof self !== 'undefined' ? self : (typeof window !== 'undefined' ? window : globalThis));
