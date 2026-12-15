'use strict';
/* =====================================================================
 * horario-solver.js  —  o solver da grade de horário (recozimento simulado em duas fases)
 *
 * ⚠️ ESTE ARQUIVO MORA NA RAIZ, e não em `tools/`, porque ele é LIDO PELA
 * TELA: `tools/` não vai ao ar (a publicação é por inclusão, §9 do
 * CLAUDE.md), e a tela do horário precisa exatamente desta regra. As
 * ferramentas de medição (`tools/horario/`) carregam ESTE arquivo.
 * 🚫 Não faça uma segunda cópia para a tela: a grade que a escola vê e a
 * grade que a medição aprova têm de ser a MESMA, e duas cópias divergiriam
 * na primeira correção feita numa delas.
 *
 * Serve aos dois mundos: `window.MapaHorarioSolver` no navegador (e no Web
 * Worker, via `self`) e `module.exports` no Node.
 * ===================================================================== */
(function (raiz) {
  /* ====================================================================
   *
   * ⚠️ A REPRESENTAÇÃO é a decisão mais importante aqui: cada turma é uma
   * PERMUTAÇÃO das suas aulas nos horários do turno. Como o quadro soma
   * exatamente o número de horários (30 = 30), isso satisfaz DE GRAÇA, e
   * para sempre, duas restrições duras: a turma nunca tem duas aulas no
   * mesmo horário e nunca tem buraco. O movimento de busca é trocar duas
   * posições DENTRO de uma turma, que preserva as duas.
   * 🚫 Não troque por "cada aula escolhe um horário livre": aí as duas
   * restrições voltam a ser violáveis e a busca passa a gastar o tempo
   * dela consertando o que a representação já garantia.
   *
   * O que sobra para a busca resolver:
   *   DURO  professor em duas turmas no mesmo horário
   *   DURO  professor em horário em que não está disponível
   *   DURO  recurso (quadra) com mais aulas que vagas
   *   SUAVE disciplina concentrada demais no mesmo dia
   *   SUAVE janela do professor (vago no meio do turno), com TETO por semana
   *         que a escola escolhe, e dia em que ele vem para menos de 3 aulas
   *   DURO  a mesma disciplina duas vezes no dia sem estar emendada
   *   DURO  a turma com horário vago no MEIO do turno dela
   *   SUAVE horário que o professor PREFERE não ter, e disciplina na aula do
   *         dia em que a turma prefere não tê-la (o nível do meio do aSc)
   *   SUAVE aula dupla não formada, ou três seguidas da mesma disciplina
   *
   * 🚫 O que a SME decidiu NÃO travar (2026-11-29), e por isso não está
   * aqui: qual disciplina começa o dia (nada de "Português nas primeiras
   * aulas"), quantas aulas o regente dá num dia (pode dar as 6) e o
   * TDC/HTPC, que fica para depois. Suposição minha que caiu: eu havia
   * posto uma penalidade para o especialista nas 2 primeiras aulas do
   * Fund 1, por conta pedagógica própria. 🚫 Não a recoloque sem pedido.
   *
   * O custo é avaliado por DELTA: só as células (professor,horário),
   * (recurso,horário), (turma,dia) e (professor,dia) que a troca mexe são
   * recalculadas. É isso que permite centenas de milhares de tentativas
   * por segundo; recalcular a grade inteira a cada troca seria ~100× mais
   * lento e é o que faz solver de horário parecer inviável no navegador.
   * ===================================================================== */

  const PESOS = {
    duro: 1000,
    espalha: 10,      // disciplina concentrada no mesmo dia
    janela: 6,        // horário vago no meio do turno do professor
    dupla: 3,         // aula que deveria ser geminada e ficou solta
    trio: 8,          // (sobrou do modelo antigo; a tripla hoje é dura — ver abaixo)
    sanduiche: 14,    // janela no meio do turno do professor, cobrada ao QUADRADO
    janelaExtra: 250, // a SEGUNDA janela da semana do mesmo professor
    periodoCurto: 250, // meio-período em que o professor vem para menos que o piso
    idaExtra: 250,     // comparecimento além do que a carga dele exige
    evitarProf: 40,   // horário que o professor prefere NÃO ter (não proibido)
    evitarDisc: 40,   // disciplina na aula do dia em que a turma prefere não tê-la
    blocoRegente: 25  // regência do Fund 1 partida em mais de um bloco no dia
  };

  /* ⚠️ `blocoRegente` existe por MEDIÇÃO, não por teoria. Com a janela do
   * professor valendo 6 e nada mais, a primeira grade válida saiu com o
   * regente do 3º A tendo 6 janelas: o especialista entrava na 2ª aula e
   * partia a rotina dele em dois pedaços. A grade estava VÁLIDA e era ruim
   * — é o "deixar o regente com o que sobrar" que a SME recusou em
   * 2026-11-29. A janela do professor sozinha não resolve porque ela é
   * barata perto do que o solver ganha em outro lugar; o que resolve é
   * cobrar diretamente a QUEBRA do bloco dentro da turma. 🚫 Não baixe
   * este peso sem olhar a grade de um regente depois. */

  const QUEREM_DUPLA = new Set(['PORTUGUES', 'MATEMATICA', 'REGENCIA', 'PRA']);

  function preparar(escola, opcoes = {}) {
    const { matriz, turmas, professores, aulas, recursos } = escola;
    /* ⚠️ `D` é o número de PERÍODOS (dia × turno), não de dias de calendário.
     * Numa escola de dois turnos são 10, e é isso que faz a janela, o
     * espalhamento e a "disciplina picada" serem medidos DENTRO do turno — o
     * almoço não é uma janela. Quem precisa do calendário (o "dia curto", que
     * pergunta se valeu a viagem) usa `matriz.diaDoPeriodo`.
     * Matriz antiga, de um turno só, cai em `dias.length`: os dois coincidem. */
    const S = matriz.slots, PD = matriz.posicoesPorDia;
    const D = matriz.periodos || matriz.dias.length;
    const nDias = matriz.nDias || matriz.dias.length;

    const iTurma = new Map(turmas.map((t, i) => [t.id, i]));
    const iProf = new Map(professores.map((p, i) => [p.id, i]));
    const iRec = new Map(recursos.map((r, i) => [r.id, i]));
    const discs = [...new Set(aulas.map(a => a.disciplina))];
    const iDisc = new Map(discs.map((d, i) => [d, i]));

    const nT = turmas.length, nP = professores.length, nR = recursos.length, nD = discs.length;
    const A = aulas.length;

    const aulaProf = new Int32Array(A), aulaDisc = new Int32Array(A),
          aulaTurma = new Int32Array(A), aulaRec = new Int32Array(A);
    /* ⚠️ `aulaProf = -1` é a aula SEM PROFESSOR — o saldo da atribuição.
     * Ela ocupa a posição da turma (a turma não pode ter buraco) e NÃO
     * entra em restrição de professor: não há quem conflitar. Tudo que é
     * "por professor" (conflito, disponibilidade, janela, tripla, bloco do
     * regente) tem de pular o -1; tudo que é "por turma" (posição,
     * disciplina duas vezes no dia) continua valendo para ela.
     * 🚫 Não trate as aulas sem professor da mesma disciplina como se
     * fossem de um mesmo professor virtual sem a SME decidir: isso reserva
     * horário para alguém que ainda não existe, e pode apertar a grade de
     * quem já está atribuído. */
    for (const a of aulas) {
      aulaProf[a.id] = a.prof ? iProf.get(a.prof) : -1;
      aulaDisc[a.id] = iDisc.get(a.disciplina);
      aulaTurma[a.id] = iTurma.get(a.turma);
      aulaRec[a.id] = a.exigeRecurso ? iRec.get(a.exigeRecurso) : -1;
    }

    const indisp = new Uint8Array(nP * S);
    for (const p of professores) {
      if (!p.disponivel) continue;
      const pi = iProf.get(p.id);
      for (let s = 0; s < S; s++) if (!p.disponivel.has(s)) indisp[pi * S + s] = 1;
    }
    /* ⚠️ O nível do meio: horário que a pessoa prefere não ter, mas aceita.
     * Custa, não barra. 🚫 Não o some ao `indisp`: ali ele viraria proibição. */
    const evita = new Uint8Array(nP * S);
    for (const p of professores) {
      if (!p.evitar) continue;
      const pi = iProf.get(p.id);
      for (const s of p.evitar) if (!indisp[pi * S + s]) evita[pi * S + s] = 1;
    }
    /* ⚠️ ONDE o professor está em OUTRA escola (desde 2026-12-04): esses
     * horários já estão no `indisp` (quem os pôs foi `aplicarOcupacaoExterna`,
     * em `horario-regra.js`), e o mapa aqui serve só para a AUDITORIA dizer o
     * nome da escola no lugar de "fora da disponibilidade". 🚫 Não o use para
     * custo nenhum: a regra é a dura, e ela já vale pelo `indisp`. */
    const foraEscola = new Map();
    for (const p of professores) {
      if (!p.foraEscola) continue;
      const pi = iProf.get(p.id);
      for (const [s, u] of Object.entries(p.foraEscola)) foraEscola.set(pi * S + Number(s), u);
    }
    /* ⚠️ Onde o professor foi SUGERIDO para outra unidade (rodada da
     * Secretaria): o custo já vale pelo `evita` (é "prefere não"); o mapa
     * serve só para a auditoria contar e dizer o nome da escola. */
    const sugeridaOutra = new Map();
    for (const p of professores) {
      if (!p.sugeridaOutra) continue;
      const pi = iProf.get(p.id);
      for (const [s, u] of Object.entries(p.sugeridaOutra)) sugeridaOutra.set(pi * S + Number(s), u);
    }
    /* ⚠️ O DESLOCAMENTO entre unidades (desde 2026-12-05, ver
     * `aplicarDeslocamento` em `horario-regra.js`). A aula de trânsito e a
     * volta à mesma unidade já estão no `indisp` (dura) ou no `evita`
     * (sugestão); o mapa aqui é só para a auditoria dizer o motivo e o nome
     * da escola. O que o solver COBRA à parte é o "vai e volta" A → B → A:
     * `vv[p]` lista, por dia com aula de fora, o intervalo (`g`) em que cada
     * horário daqui cai, e as aulas daqui no dia têm de ficar todas no mesmo
     * intervalo. 🚫 Não o transforme em proibição de horário: qual intervalo
     * é o certo depende de onde o resto das aulas dele caiu. */
    const deslocamento = new Map();
    const vv = new Array(nP).fill(null);
    let vvMaxG = 1;
    for (const p of professores) {
      const pi = iProf.get(p.id);
      for (const [campo, duro] of [['deslocamento', true], ['deslocamentoSug', false]]) {
        if (!p[campo]) continue;
        for (const [s, x] of Object.entries(p[campo]))
          deslocamento.set(pi * S + Number(s), { tipo: x.tipo, unidade: x.unidade, duro });
      }
      if (!p.vaiVolta || !p.vaiVolta.length) continue;
      vv[pi] = p.vaiVolta.map(g => {
        const nG = g.fora.length + 1;
        if (nG > vvMaxG) vvMaxG = nG;
        return { duro: g.duro, dia: g.dia, nG, fora: g.fora,
                 slots: Int32Array.from(g.slots.map(x => x.s)),
                 gap: Int32Array.from(g.slots.map(x => x.g)) };
      });
    }
    /* O mesmo para a turma, por disciplina × aula do dia. */
    const evitaDisc = new Uint8Array(nD * PD);
    for (const r of (escola.evitarDisc || [])) {
      if (!iDisc.has(r.disciplina)) continue;
      const k = iDisc.get(r.disciplina);
      for (const i of r.posicoes) if (i >= 0 && i < PD) evitaDisc[k * PD + i] = 1;
    }

    const capRec = new Int32Array(nR);
    for (const r of recursos) capRec[iRec.get(r.id)] = r.capacidade;

    /* ⚠️ `pisoDia` é quantas aulas o professor dá num dia em que VEM à
     * escola. A SME pediu 3 (2026-11-29: "tem muito professor regente que
     * está indo dar apenas uma aula no dia"), mas quem tem menos de 3 aulas
     * na escola inteira não consegue 3 em dia nenhum — para esse, o piso é a
     * carga dele, e ele vem num dia só. 🚫 Não crave 3: isso tornaria
     * impossível a grade de quem tem 1 ou 2 aulas aqui, que é justamente o
     * itinerante com um pedaço pequeno de jornada nesta unidade. */
    /* ⚠️ O TETO DE JANELAS é PARÂMETRO, não constante (pedido da SME em
     * 2026-11-29: "começa com 3 janelas por professor por semana e depois vai
     * pedindo para rodar com 2, com 1; aí a gente vai vendo o que ele dá de
     * flexibilidade"). O padrão é 3 — solto — porque apertar é decisão de
     * quem monta, caso a caso, e a escola paga o aperto em dias de 1 aula.
     * 🚫 Não crave 1: foi medido que ele empurra o professor de volta para o
     * dia de uma aula só, que é o defeito oposto (ver §5 do README). */
    const tetoJanelas = opcoes.tetoJanelas === undefined ? 3 : opcoes.tetoJanelas;
    const cargaProf = new Int32Array(nP);
    for (const a of aulas) if (a.prof) cargaProf[iProf.get(a.prof)]++;
    const pisoDia = new Int32Array(nP);
    for (let p = 0; p < nP; p++) pisoDia[p] = Math.min(opcoes.minimoPorDia || 3, cargaProf[p]);

    /* Especialistas do Fund 1: quando entram, o regente sai da sala. */
    const especialistaF1 = new Uint8Array(nD);
    for (const d of escola.especialistaF1 || []) if (iDisc.has(d)) especialistaF1[iDisc.get(d)] = 1;
    const iRegencia = iDisc.has('REGENCIA') ? iDisc.get('REGENCIA') : -1;
    /* Quem pode emendar três aulas seguidas: só o regente da turma.
     * A tripla é contada por PROFESSOR, nunca por disciplina — é isso que
     * faz "regência + regência + PRA do mesmo professor" ser uma tripla do
     * regente (permitida) e "regência + PRA de professores diferentes" não
     * ser tripla nenhuma. 🚫 Não volte a contar por disciplina. */
    const ehRegente = new Uint8Array(nP);
    for (const p of professores) if (p.ehRegente || p.turmaFixa) ehRegente[iProf.get(p.id)] = 1;
    const blocos = matriz.blocos;
    /* Teto por dia de cada (turma, disciplina): espalhar a semana. */
    const maxDia = new Int32Array(nT * nD).fill(99);
    const querDupla = new Uint8Array(nD);
    for (const d of discs) if (QUEREM_DUPLA.has(d)) querDupla[iDisc.get(d)] = 1;
    /* ⚠️ TETO DE DUAS AULAS POR DIA para disciplina de especialista, não
     * `qtd/5`. A SME foi explícita em 2026-11-29: Ed. Física com 3 aulas
     * pode dar 2 na segunda e 1 na quinta, e Matemática com 6 pode sair
     * "dupla, dupla e dupla" ou "duas duplas e duas simples". Ou seja: duas
     * no mesmo dia é o normal, três é que não. Com `ceil(3/5) = 1` a tela
     * cobrava uma distribuição que a rede não pede, e essa cobrança brigava
     * com as janelas do professor — medido: apertá-la melhorava o
     * espalhamento e piorava as janelas dos regentes de 6 para 11.
     * 🚫 Não volte ao teto proporcional. */
    for (const t of turmas) {
      const ti = iTurma.get(t.id);
      for (const [disc, qtd] of Object.entries(t.quadro)) {
        /* ⚠️ `nDias`, não `D`: a turma vive em UM turno, então a semana dela
         * tem 5 dias mesmo quando a escola tem 10 períodos. Com `D` o teto
         * cairia pela metade numa escola de dois turnos, sem nada acusar. */
        maxDia[ti * nD + iDisc.get(disc)] = Math.max(2, Math.ceil(qtd / nDias));
      }
    }
    /* ⚠️ O teto de espalhamento NÃO vale para o que o REGENTE da turma dá
     * (regência e, quando é dele, o projeto). Espalhar pela semana é regra
     * de disciplina de especialista: 3 aulas de Ed. Física querem 3 dias.
     * A regência é o contrário — quanto mais contígua, melhor a rotina da
     * turma —, e com 19 aulas em 5 dias ela é ~4 por dia, chegando a 5.
     * ⚠️ Medido em 2026-11-29: com a regência dentro do teto, subir o peso
     * do espalhamento de 10 para 40 derrubava os "excessos" de 25 para 13
     * e PIORAVA as janelas dos regentes de 6 para 11 — a regra errada
     * comprava um defeito com outro, e os dois aparecem na mesma grade.
     * 🚫 Não devolva a regência ao teto. */
    const discDoRegente = new Uint8Array(nT * nD);
    /* ⚠️ A turma pode DECLARAR qual disciplina é a regência dela, e isso não é
     * redundante com o laço abaixo: quando o regente está afastado sem
     * substituto, a sala cai no SALDO e a aula fica sem professor — mas as 19
     * aulas continuam sendo a regência daquela turma, e espalhá-las como
     * disciplina de especialista é justamente o que não se quer. Medido em
     * 2026-11-30 na José Delibo: o 4º B da tarde está nesse estado. */
    for (const t of turmas) {
      if (t.regencia && iDisc.has(t.regencia)) {
        discDoRegente[iTurma.get(t.id) * nD + iDisc.get(t.regencia)] = 1;
      }
    }
    for (const a of aulas) {
      if (!a.prof) continue;
      const pi = iProf.get(a.prof), ti = iTurma.get(a.turma);
      if (ehRegente[pi] && professores[pi].turmaFixa === a.turma) {
        maxDia[ti * nD + iDisc.get(a.disciplina)] = 99;
        discDoRegente[ti * nD + iDisc.get(a.disciplina)] = 1;
      }
    }

    /* ⚠️ O PISO DO DIA NÃO PODE COBRAR O IMPOSSÍVEL — e isso é colisão entre
     * duas regras que a SME pediu no mesmo dia, não falha do solver.
     * Medido em 2026-11-30 na José Delibo: um professor com 6 aulas de
     * Matemática numa ÚNICA turma esbarra no teto de 2 aulas da mesma
     * disciplina por dia, então o máximo que ele consegue é 2 por dia — e o
     * piso de 3 ficava eternamente violado. Os dois professores nessa situação
     * respondiam por 1.500 dos 1.514 pontos de custo da escola, e o solver
     * gastava a busca inteira perseguindo um alvo inalcançável, podendo piorar
     * o resto para chegar perto dele.
     * O piso de cada professor passa a ser limitado por três coisas: o que a
     * escola pediu, a carga dele na unidade, e QUANTAS AULAS CABEM num dia
     * dele — a soma dos tetos por disciplina das turmas em que ele dá aula,
     * até o tamanho do dia. 🚫 Não volte a cobrar o piso cru: custo que não
     * pode ser zerado não orienta busca nenhuma, só a desvia. */
    const paresDoProf = Array.from({ length: nP }, () => new Set());
    for (const a of aulas) {
      if (!a.prof) continue;
      paresDoProf[iProf.get(a.prof)].add(iTurma.get(a.turma) * nD + iDisc.get(a.disciplina));
    }
    const cabeNoDia = new Int32Array(nP);
    for (let p = 0; p < nP; p++) {
      let soma = 0;
      for (const k of paresDoProf[p]) soma += Math.min(PD, maxDia[k]);
      cabeNoDia[p] = Math.min(PD, soma || PD);
    }
    for (let p = 0; p < nP; p++) pisoDia[p] = Math.min(pisoDia[p], cabeNoDia[p]);

  /* ⚠️ O PISO DE AULAS É POR MEIO-PERÍODO (ver `custoProfSemana`), e é
   * limitado pelo que CABE num meio-período dele e pela carga que ele tem
   * aqui: cobrar mais é cobrar o impossível, e custo que não zera não
   * orienta busca nenhuma — só a desvia. */
  const PISO_PER = opcoes.minimoPorPeriodo === undefined ? 3 : opcoes.minimoPorPeriodo;
  const pisoPeriodo = new Int32Array(nP);
  for (let p = 0; p < nP; p++) {
    pisoPeriodo[p] = Math.min(PISO_PER, cabeNoDia[p], cargaProf[p]);
  }

  /* ⚠️ TETO DE COMPARECIMENTOS: quantas vezes o professor VEM à escola na
   * semana (um comparecimento = um meio-período com ao menos uma aula).
   * Pedido da SME em 2026-11-30: "quantidade máxima de dias que o professor
   * pode ir".
   * ⚠️ O teto NÃO é um número solto: ele parte do MÍNIMO QUE A CARGA EXIGE,
   * calculado POR TURNO — as aulas que o professor tem em turmas da manhã só
   * cabem em manhãs, e num meio-período ele dá no máximo `cabeNoDia`. Um
   * professor de 32 h/a não cabe em dois meios-períodos, e cobrar isso dele
   * seria repetir o erro do piso do dia. A folga acima do mínimo é a escolha
   * de quem monta: 0 aperta ao máximo, 2 deixa o solver respirar.
   * Medido na José Delibo ANTES da regra: 181 comparecimentos contra 113 de
   * mínimo — 68 idas evitáveis, entre elas quatro tardes de uma aula só. */
  const FOLGA = opcoes.folgaComparecimentos === undefined ? 1 : opcoes.folgaComparecimentos;
  const minComp = new Int32Array(nP), tetoComp = new Int32Array(nP);
  {
    const turnoDaTurma = turmas.map(t => t.turno || (matriz.turnos || ['M'])[0]);
    const porTurno = Array.from({ length: nP }, () => new Map());
    for (const a of aulas) {
      if (!a.prof) continue;
      const pi = iProf.get(a.prof), tn = turnoDaTurma[iTurma.get(a.turma)];
      porTurno[pi].set(tn, (porTurno[pi].get(tn) || 0) + 1);
    }
    for (let p = 0; p < nP; p++) {
      const cabe = Math.max(1, cabeNoDia[p]);
      let m = 0;
      for (const n of porTurno[p].values()) m += Math.ceil(n / cabe);
      minComp[p] = m;
      tetoComp[p] = m + Math.max(0, FOLGA);
    }
  }

    const ehF1 = new Uint8Array(nT);
    for (const t of turmas) ehF1[iTurma.get(t.id)] = t.segmento === 'F1' ? 1 : 0;

    /* Aulas de cada turma, na ordem: é o conteúdo inicial da permutação. */
    const daTurma = Array.from({ length: nT }, () => []);
    for (const a of aulas) daTurma[iTurma.get(a.turma)].push(a.id);

    /* ⚠️ A turma só se move nos slots do PRÓPRIO TURNO. Sem isto o solver
     * mandaria uma turma da manhã para a tarde — e, pior, ela ficaria
     * "válida", porque o conflito de professor é por slot e os slots da tarde
     * estão livres para quem só dá aula de manhã.
     * Turma sem turno declarado (ou matriz de um turno) usa a semana inteira,
     * que é o comportamento antigo. */
    const turmaSlots = turmas.map(t => {
      const tn = t.turno;
      if (!tn || !matriz.slotsDoTurno || !(matriz.turnos || []).includes(tn)) {
        return Array.from({ length: S }, (_, i) => i);
      }
      /* `t.posicoes`: o dia da TURMA, que pode ser menor que o da faixa */
      return matriz.slotsDoTurno(tn, t.posicoes, t.porDia);
    });
    const turmaPeriodos = turmas.map((t, i) => {
      const ps = new Set(turmaSlots[i].map(x => Math.floor(x / PD)));
      return [...ps];
    });

    /* `opcoes.fixos` = [{ turma, slot, aula }] — a aula pode ser -1 (horário
     * que o gestor deixou vago de propósito). Fixo em slot que não é da
     * turma é IGNORADO: a turma só existe no turno dela. */
    const fixoMapa = new Uint8Array(nT * S);
    const fixoDe = new Int32Array(nT * S).fill(-2);
    for (const f of (opcoes.fixos || [])) {
      const t = typeof f.turma === 'number' ? f.turma : iTurma.get(f.turma);
      /* ⚠️ Turma fora da faixa derrubava a preparação inteira
       * (`turmaSlots[999]` é undefined). Fixo que não faz sentido é
       * IGNORADO, nunca fatal: ele vem do navegador, onde uma grade guardada
       * pode ter envelhecido. */
      if (t == null || !(t >= 0 && t < nT)) continue;
      if (!(f.slot >= 0 && f.slot < S)) continue;
      if (!turmaSlots[t].includes(f.slot)) continue;
      fixoMapa[t * S + f.slot] = 1;
      fixoDe[t * S + f.slot] = (f.aula == null ? -1 : f.aula);
    }

    return { matriz, turmas, professores, aulas, recursos, discs,
             iTurma, iProf, iRec, iDisc, nT, nP, nR, nD, A, S, D, PD, nDias,
             turmaSlots, turmaPeriodos,
             aulaProf, aulaDisc, aulaTurma, aulaRec, indisp, foraEscola, sugeridaOutra, capRec,
             deslocamento, vv, vvTmp: new Int32Array(vvMaxG),
             maxDia, querDupla, discDoRegente, especialistaF1, ehF1, iRegencia, ehRegente, blocos, daTurma,
             cargaProf, pisoDia, cabeNoDia, pisoPeriodo, minComp, tetoComp,
           tetoJanelas, evita, evitaDisc,
             /* ⚠️ FIXOS: o que o gestor posicionou à mão (desde 2026-12-01).
              * `fixo[t*S+s]` marca o horário que não se move, e `fixoAula`
              * diz QUAL aula mora nele. O solver reorganiza só o resto, que
              * é o pedido da SME: "depois que mexer, roda o solver de novo
              * para corrigir os conflitos". 🚫 Não trate o fixo como
              * restrição de CUSTO: custo alto ainda deixa o solver mover a
              * aula quando o resto compensa, e o gestor veria o próprio
              * ajuste desfeito. Fixo é fixo. */
             fixo: fixoMapa, fixoAula: fixoDe,
             pesos: { ...PESOS, ...(opcoes.pesos || {}) } };
  }

  function criarEstado(C, rnd) {
    const { nT, S, nP, nR, daTurma, turmaSlots } = C;
    const grade = new Int32Array(nT * S).fill(-1);
    const ocupProf = new Int32Array(nP * S);
    const ocupRec = new Int32Array(nR * S);
    for (let t = 0; t < nT; t++) {
      /* ⚠️ A turma pode ter MENOS aulas que horários — na base real isso é o
       * normal fora do Fundamental. Os horários que sobram entram como BURACOS
       * (-1) na permutação, e por isso eles também se movem: antes a lista era
       * só das aulas, e os vagos ficavam presos no fim da semana, onde a busca
       * nunca os alcançava. 🚫 Não volte a preencher só `ids.length`. */
      const meus = turmaSlots[t];
      const ids = daTurma[t].slice();
      while (ids.length < meus.length) ids.push(-1);
      /* ⚠️ O que está FIXO sai do sorteio: vai direto para o slot dele, e as
       * demais aulas embaralham só nos horários que sobraram. Embaralhar
       * tudo e "consertar depois" desfaria o ajuste do gestor no primeiro
       * reinício do recozimento, sem nada acusar. */
      const postos = new Map();
      let livres = meus;
      if (C.fixo) {
        livres = [];
        for (const s of meus) {
          if (!C.fixo[t * S + s]) { livres.push(s); continue; }
          const a = C.fixoAula[t * S + s];
          postos.set(s, a);
          const k = ids.indexOf(a < 0 ? -1 : a);
          if (k >= 0) ids.splice(k, 1);
        }
      }
      while (ids.length < livres.length) ids.push(-1);
      for (let i = ids.length - 1; i > 0; i--) {
        const j = Math.floor(rnd() * (i + 1));
        [ids[i], ids[j]] = [ids[j], ids[i]];
      }
      let kLivre = 0;
      for (let k = 0; k < meus.length; k++) {
        const s = meus[k];
        const a = postos.has(s) ? postos.get(s) : (kLivre < ids.length ? ids[kLivre++] : -1);
        grade[t * S + s] = a;
        if (a < 0) continue;
        if (C.aulaProf[a] >= 0) ocupProf[C.aulaProf[a] * S + s]++;
        const r = C.aulaRec[a];
        if (r >= 0) ocupRec[r * S + s]++;
      }
    }
    return { grade, ocupProf, ocupRec };
  }

  /* ---- custo das células, usado tanto no total quanto no delta ---- */

  function custoProfSlot(C, E, p, s) {
    const o = E.ocupProf[p * C.S + s];
    if (o === 0) return 0;
    let c = (o - 1) * C.pesos.duro;                       // duas turmas ao mesmo tempo
    if (C.indisp[p * C.S + s]) c += o * C.pesos.duro;     // fora da disponibilidade
    if (C.evita[p * C.S + s]) c += o * C.pesos.evitarProf; // preferia não, mas pode
    return c;
  }
  function custoRecSlot(C, E, r, s) {
    const o = E.ocupRec[r * C.S + s];
    const cap = C.capRec[r];
    return o > cap ? (o - cap) * C.pesos.duro : 0;
  }
  function custoTurmaDia(C, E, t, d) {
    const { S, PD, nD, pesos } = C;
    const base = t * S + d * PD;
    let c = 0;
    const conta = new Int32Array(nD);
    for (let i = 0; i < PD; i++) {
      const a = E.grade[base + i];
      if (a < 0) continue;
      conta[C.aulaDisc[a]]++;
      if (C.evitaDisc[C.aulaDisc[a] * PD + i]) c += pesos.evitarDisc;
    }
    for (let k = 0; k < nD; k++) {
      if (!conta[k]) continue;
      const teto = C.maxDia[t * nD + k];
      /* ⚠️ DURA: duas aulas da mesma disciplina no dia é o normal da rede
       * (SME, 2026-11-29: Ed. Física 2 na segunda e 1 na quinta; Matemática
       * "dupla, dupla e dupla"), três não é. Como suave, com peso 10, o
       * solver trocava: medido, o 4º A saiu com Ed. Física 3× na mesma
       * quarta — a turma com toda a Ed. Física da semana num dia só. O que
       * é isento daqui é o que o REGENTE da turma dá (ele pode dar as 6
       * aulas do dia). */
      if (conta[k] > teto) c += (conta[k] - teto) * pesos.duro;
    }

    /* ⚠️ A TURMA NÃO PODE TER JANELA — buraco no meio do turno dela. É DURA, e
     * não é a mesma coisa que a janela do professor: ali uma pessoa espera um
     * horário; aqui uma classe inteira de crianças fica sem aula no meio da
     * manhã, e ninguém as recebe. Quando a turma tem menos aulas que horários,
     * os vagos ficam nas PONTAS — ela entra mais tarde ou sai mais cedo.
     * Isso só passa a existir fora do Fundamental, onde o quadro não soma os
     * 30; no Fundamental a turma é saturada e a conta dá zero de graça. */
    {
      let primeira = -1, ultima = -1, n = 0;
      for (let i = 0; i < PD; i++) {
        if (E.grade[base + i] >= 0) { if (primeira < 0) primeira = i; ultima = i; n++; }
      }
      if (n > 1) {
        const vagos = ultima - primeira + 1 - n;
        if (vagos > 0) c += vagos * pesos.duro;
      }
    }

    /* ⚠️ Tudo que é SEQUÊNCIA é contado DENTRO de um bloco do dia, porque
     * o recreio separa a 3ª da 4ª aula: ali não há emenda nenhuma. */
    for (const bloco of C.blocos) {
      const n = bloco.length;

      /* Tripla, por PROFESSOR: dura para quem não é regente da turma. */
      let i = 0;
      while (i < n) {
        const a = E.grade[base + bloco[i]];
        if (a < 0) { i++; continue; }
        const pr = C.aulaProf[a];
        if (pr < 0) { i++; continue; }        // aula sem professor não emenda
        let j = i;
        while (j + 1 < n) {
          const b = E.grade[base + bloco[j + 1]];
          if (b < 0 || C.aulaProf[b] !== pr) break;
          j++;
        }
        const run = j - i + 1;
        if (run >= 3 && !C.ehRegente[pr]) c += (run - 2) * pesos.duro;
        i = j + 1;
      }

      /* Aula dupla desejada, por disciplina: a aula que ficou sozinha no
       * bloco, havendo outra no mesmo dia, é a que se queria emendar. */
      i = 0;
      while (i < n) {
        const a = E.grade[base + bloco[i]];
        if (a < 0) { i++; continue; }
        const k = C.aulaDisc[a];
        let j = i;
        while (j + 1 < n) {
          const b = E.grade[base + bloco[j + 1]];
          if (b < 0 || C.aulaDisc[b] !== k) break;
          j++;
        }
        if (j === i && C.querDupla[k] && conta[k] >= 2) c += pesos.dupla;
        i = j + 1;
      }

      /* ⚠️ A AULA PICADA: a disciplina que acontece duas vezes no mesmo dia
       * tem de ser EMENDADA, nunca separada por outra aula. Relato da SME em
       * 2026-11-29, olhando a grade: "encontrei aulas sanduíches" — o 7º A
       * com Português na 1ª e na 6ª, o 8º A com Inglês na 1ª e na 5ª, o 9º A
       * com Matemática na 3ª e na 5ª. O professor entra na sala, sai e volta,
       * e a turma tem a mesma matéria duas vezes sem continuidade.
       * ⚠️ Isto NÃO é a janela do professor, e foi o que me enganou: ele pode
       * estar em OUTRA turma no horário do meio, então a grade dele não tem
       * buraco nenhum — medido, a escola inteira tinha 3 janelas e o defeito
       * estava em toda parte. A janela se mede no professor; a aula picada,
       * na turma.
       * Como DURA: com peso suave de 3, o solver trocava isso por qualquer
       * outra coisa. Duas no mesmo dia emendam; não emendando, vão para dias
       * diferentes — e o teto de duas por dia continua valendo.
       * ⚠️ O que o REGENTE da turma dá é isento: ele tem 19 a 23 aulas na
       * semana, não cabe em um bloco, e a continuidade dele já é cobrada pelo
       * bloco do regente, logo abaixo. */
      for (let k = 0; k < nD; k++) {
        if (conta[k] < 2 || C.discDoRegente[t * nD + k]) continue;
        let pedacos = 0, dentro = false;
        for (let q = 0; q < PD; q++) {
          const a = E.grade[base + q];
          const ehK = a >= 0 && C.aulaDisc[a] === k;
          /* o recreio separa: a 3ª e a 4ª nunca são o mesmo pedaço */
          if (ehK && (!dentro || q === C.matriz.recreioApos)) pedacos++;
          dentro = ehK;
        }
        if (pedacos > 1) c += (pedacos - 1) * pesos.duro;
      }

      /* Bloco do regente: dentro do bloco do dia, o tempo dele com a turma
       * tem de ser um pedaço contínuo.
       * ⚠️ Contado pelo PROFESSOR regente, não pela disciplina REGÊNCIA.
       * Quando o projeto (PRA/PRP) é do próprio regente, regência e projeto
       * são tempo CONTÍNUO dele com a mesma turma, e contar por disciplina
       * fazia a quebra desaparecer: medido em 2026-11-29, o 3º A saiu com
       * "REGÊNCIA · Arte · PRA" na segunda — a Arte partindo o tempo do
       * regente ao meio — e esta penalidade não disparou, porque havia só
       * um pedaço de REGÊNCIA. É a mesma razão pela qual a tripla é contada
       * por professor. 🚫 Não volte a contar por disciplina. */
      if (C.ehF1[t]) {
        let pedacos = 0, anterior = -1;
        for (let q = 0; q < n; q++) {
          const a = E.grade[base + bloco[q]];
          const pr = a >= 0 && C.aulaProf[a] >= 0 && C.ehRegente[C.aulaProf[a]] && C.aulaTurma[a] === t ? C.aulaProf[a] : -1;
          if (pr >= 0 && pr !== anterior) pedacos++;
          anterior = pr;
        }
        if (pedacos > 1) c += (pedacos - 1) * pesos.blocoRegente;
      }
    }
    return c;
  }
  /* ⚠️ O custo do professor é da SEMANA INTEIRA, não de um dia, e isso não é
   * detalhe de implementação: a SME pediu "até uma janela por semana para cada
   * professor" (2026-11-29) — "ao invés de 2 janelas para o mesmo professor, uma
   * janela para um e uma para outro". Um teto por semana não cabe num custo
   * calculado dia a dia: dois dias com uma janela cada seriam baratos olhando um
   * de cada vez, e caríssimos olhando a semana. Por isso esta função varre os
   * cinco dias do professor de uma vez, e é ela que o delta recalcula.
   * 🚫 Não volte a um custo por (professor, dia): o teto da semana some. */
  /* Quantas aulas daqui, no dia do grupo, estão FORA do intervalo que
   * concentra mais aulas — o que teria de mudar de lugar para o professor
   * não ir à outra unidade e voltar. 0 quando está tudo num intervalo só. */
  function vaiEVoltaDoGrupo(C, E, p, g) {
    const cnt = C.vvTmp;
    cnt.fill(0, 0, g.nG);
    let n = 0, max = 0;
    for (let i = 0; i < g.slots.length; i++) {
      if (E.ocupProf[p * C.S + g.slots[i]] <= 0) continue;
      n++;
      const v = ++cnt[g.gap[i]];
      if (v > max) max = v;
    }
    return n - max;
  }

  function custoProfSemana(C, E, p) {
    const { S, PD, D, pesos } = C;
    let c = 0, janelas = 0, comparecimentos = 0;
    if (C.vv && C.vv[p]) for (const g of C.vv[p]) {
      const x = vaiEVoltaDoGrupo(C, E, p, g);
      if (x) c += x * (g.duro ? pesos.duro : pesos.evitarProf);
    }
    /* ⚠️ TUDO AQUI É MEDIDO POR MEIO-PERÍODO, e isso é correção de rumo, não
     * estilo. A régua anterior somava manhã e tarde do mesmo dia para decidir
     * se "valeu a viagem", com o raciocínio de que o professor ficaria na
     * escola entre os turnos. Medido na José Delibo em 2026-11-30, com a SME
     * olhando: uma professora com 4-6-6-5-4 de manhã e 1-1-1-1-1 de tarde —
     * ela volta CINCO vezes à tarde para dar uma aula, e nada custava, porque
     * o dia somava cinco. 🚫 Não volte a somar os turnos do dia: o intervalo
     * entre eles passa de uma hora, a aula pode ser a 1ª da manhã e a última
     * da tarde, e quem monta a grade enxerga o meio-período. */
    for (let d = 0; d < D; d++) {
      let primeira = -1, ultima = -1, n = 0;
      for (let i = 0; i < PD; i++) {
        if (E.ocupProf[p * S + d * PD + i] > 0) {
          if (primeira < 0) primeira = i;
          ultima = i; n++;
        }
      }
      if (!n) continue;
      /* veio a este meio-período: conta a ida e cobra o piso DELE */
      comparecimentos++;
      if (n < C.pisoPeriodo[p]) c += (C.pisoPeriodo[p] - n) * pesos.periodoCurto;
      if (n === 1) continue;
      const vazios = ultima - primeira + 1 - n;
      if (!vazios) continue;
      /* ⚠️ Cobrado ao QUADRADO. É a "aula sanduíche" que a SME pediu para
       * evitar: dar a 1ª aula e voltar só na 5ª é muito pior que ter uma
       * janela de um horário em três dias — e, no custo linear, as duas
       * coisas pesavam igual. O recreio NÃO conta como janela: ele não é uma
       * posição da matriz, e a janela nunca atravessa o almoço, porque cada
       * meio-período é contado à parte. */
      c += vazios * vazios * pesos.sanduiche;
      janelas += vazios;
    }
    /* ⚠️ A IDA A MAIS, acima do que a carga dele EXIGE (`tetoComp`, que parte
     * do mínimo por turno). É o que impede as 4 tardes de uma aula: elas
     * continuam cabendo no piso quando o piso é baixo, mas são 4 viagens
     * onde 1 bastaria. 🚫 Não troque este teto por um número fixo de dias:
     * um professor de 32 h/a não cabe em 2 meios-períodos, e cobrar isso
     * seria cobrar o impossível. */
    if (comparecimentos > C.tetoComp[p]) {
      c += (comparecimentos - C.tetoComp[p]) * pesos.idaExtra;
    }
    if (janelas > C.tetoJanelas) c += (janelas - C.tetoJanelas) * pesos.janelaExtra;
    return c;
  }

  function custoTotal(C, E) {
    let c = 0;
    for (let p = 0; p < C.nP; p++) {
      for (let s = 0; s < C.S; s++) c += custoProfSlot(C, E, p, s);
      c += custoProfSemana(C, E, p);
    }
    for (let r = 0; r < C.nR; r++) for (let s = 0; s < C.S; s++) c += custoRecSlot(C, E, r, s);
    for (let t = 0; t < C.nT; t++) for (const d of C.turmaPeriodos[t]) c += custoTurmaDia(C, E, t, d);
    return c;
  }
  function violacoesDuras(C, E) {
    let n = 0;
    for (let p = 0; p < C.nP; p++) for (let s = 0; s < C.S; s++) {
      const o = E.ocupProf[p * C.S + s];
      if (o > 1) n += o - 1;
      if (o > 0 && C.indisp[p * C.S + s]) n += o;
    }
    for (let r = 0; r < C.nR; r++) for (let s = 0; s < C.S; s++) {
      const o = E.ocupRec[r * C.S + s];
      if (o > C.capRec[r]) n += o - C.capRec[r];
    }
    if (C.vv) for (let p = 0; p < C.nP; p++) if (C.vv[p])
      for (const g of C.vv[p]) if (g.duro) n += vaiEVoltaDoGrupo(C, E, p, g);
    return n;
  }

  /* ---- a troca e o seu delta ---- */

  function aplicar(C, E, t, s1, s2) {
    const { S } = C;
    const a1 = E.grade[t * S + s1], a2 = E.grade[t * S + s2];
    if (a1 >= 0) { if (C.aulaProf[a1] >= 0) E.ocupProf[C.aulaProf[a1] * S + s1]--; const r = C.aulaRec[a1]; if (r >= 0) E.ocupRec[r * S + s1]--; }
    if (a2 >= 0) { if (C.aulaProf[a2] >= 0) E.ocupProf[C.aulaProf[a2] * S + s2]--; const r = C.aulaRec[a2]; if (r >= 0) E.ocupRec[r * S + s2]--; }
    E.grade[t * S + s1] = a2; E.grade[t * S + s2] = a1;
    if (a2 >= 0) { if (C.aulaProf[a2] >= 0) E.ocupProf[C.aulaProf[a2] * S + s1]++; const r = C.aulaRec[a2]; if (r >= 0) E.ocupRec[r * S + s1]++; }
    if (a1 >= 0) { if (C.aulaProf[a1] >= 0) E.ocupProf[C.aulaProf[a1] * S + s2]++; const r = C.aulaRec[a1]; if (r >= 0) E.ocupRec[r * S + s2]++; }
  }

  function custoLocal(C, E, t, s1, s2, a1, a2) {
    const { S, PD } = C;
    const d1 = Math.floor(s1 / PD), d2 = Math.floor(s2 / PD);
    let c = 0;
    const ps = new Set();
    if (a1 >= 0 && C.aulaProf[a1] >= 0) ps.add(C.aulaProf[a1]);
    if (a2 >= 0 && C.aulaProf[a2] >= 0) ps.add(C.aulaProf[a2]);
    for (const p of ps) {
      c += custoProfSlot(C, E, p, s1) + custoProfSlot(C, E, p, s2);
      c += custoProfSemana(C, E, p);   // a semana inteira: o teto é dela
    }
    const rs = new Set(); if (a1 >= 0 && C.aulaRec[a1] >= 0) rs.add(C.aulaRec[a1]); if (a2 >= 0 && C.aulaRec[a2] >= 0) rs.add(C.aulaRec[a2]);
    for (const r of rs) c += custoRecSlot(C, E, r, s1) + custoRecSlot(C, E, r, s2);
    c += custoTurmaDia(C, E, t, d1);
    if (d2 !== d1) c += custoTurmaDia(C, E, t, d2);
    return c;
  }

  /* =====================================================================
   * A BUSCA, em DUAS FASES — e isto não é afinação, é correção de um defeito
   * medido em 2026-11-29.
   *
   * Com uma fase só, o solver trocava regra DURA por conforto. A conta é
   * simples: uma violação dura custava 1000 e as suaves iam somando (250 por
   * janela extra, 250 por dia curto, 14×vazios² por janela…), então a partir
   * de quatro ou cinco incômodos valia a pena deixar um professor em duas
   * salas ao mesmo tempo. Medido: o cenário dos itinerantes deixou de achar
   * grade VÁLIDA no instante em que as duas regras novas entraram.
   *
   *   fase 1  só as restrições DURAS, suaves zeradas: acha uma grade válida
   *   fase 2  a partir dela, todas as restrições, com o duro em 1e6 — uma
   *           violação dura passa a ser inalcançável pelo recozimento, em vez
   *           de apenas cara
   *
   * 🚫 Não volte a uma fase só, e 🚫 não suba peso de restrição suave sem
   * conferir que a soma de TODAS elas continua menor que UMA dura: é essa
   * desigualdade que separa "a grade vale" de "a grade é boa".
   * ===================================================================== */

  function recozer(C, E, rnd, prazo, passos, T0, T1, aoMelhorar) {
    let custo = custoTotal(C, E);
    let melhorCusto = custo;
    let melhor = { grade: E.grade.slice(), ocupProf: E.ocupProf.slice(), ocupRec: E.ocupRec.slice() };
    let iteracoes = 0;

    for (let i = 0; i < passos; i++) {
      if ((i & 2047) === 0 && Date.now() >= prazo) break;
      const Temp = T0 * Math.pow(T1 / T0, i / passos);
      const t = Math.floor(rnd() * C.nT);
      /* ⚠️ Os dois slots saem dos slots DA TURMA, nunca de [0, S): numa escola
       * de dois turnos, sortear na semana inteira mandaria metade das trocas
       * para o turno errado — e as que "funcionassem" seriam grade inválida
       * com custo zero, porque lá não há com quem conflitar. */
      const meus = C.turmaSlots[t];
      const s1 = meus[Math.floor(rnd() * meus.length)],
            s2 = meus[Math.floor(rnd() * meus.length)];
      if (s1 === s2) continue;
      /* o que o gestor fixou não se move */
      if (C.fixo && (C.fixo[t * C.S + s1] || C.fixo[t * C.S + s2])) continue;
      const a1 = E.grade[t * C.S + s1], a2 = E.grade[t * C.S + s2];
      if (a1 >= 0 && a2 >= 0 && C.aulaProf[a1] === C.aulaProf[a2] && C.aulaDisc[a1] === C.aulaDisc[a2]) continue;

      const antes = custoLocal(C, E, t, s1, s2, a1, a2);
      aplicar(C, E, t, s1, s2);
      const delta = custoLocal(C, E, t, s1, s2, a1, a2) - antes;
      iteracoes++;

      if (delta <= 0 || rnd() < Math.exp(-delta / Temp)) {
        custo += delta;
        if (custo < melhorCusto) {
          melhorCusto = custo;
          melhor = { grade: E.grade.slice(), ocupProf: E.ocupProf.slice(), ocupRec: E.ocupRec.slice() };
          if (aoMelhorar) aoMelhorar(melhorCusto, melhor);
          if (melhorCusto === 0) break;
        }
      } else {
        aplicar(C, E, t, s1, s2);
      }
    }
    return { custo: melhorCusto, melhor, iteracoes };
  }

  function montar(escola, opcoes = {}) {
    const C = preparar(escola, opcoes);
    const limiteMs = opcoes.limiteMs || 10000;
    const fracaoFase1 = opcoes.fracaoFase1 || 0.35;
    let x = (opcoes.semente || 12345) >>> 0;
    const rnd = () => { x ^= x << 13; x >>>= 0; x ^= x >> 17; x ^= x << 5; x >>>= 0; return x / 4294967296; };

    const pesosFinais = { ...C.pesos, duro: 1e6 };
    const soDuras = { ...C.pesos, sanduiche: 0, janelaExtra: 0,
                      periodoCurto: 0, idaExtra: 0,
                      blocoRegente: 0, dupla: 0, trio: 0, evitarProf: 0, evitarDisc: 0 };

    const t0 = Date.now();
    const historico = [];
    let melhor = null, melhorCusto = Infinity, iteracoes = 0, reinicios = 0;
    let valida = null, msValida = null;
    const copiar = (E) => ({ grade: E.grade.slice(), ocupProf: E.ocupProf.slice(),
                             ocupRec: E.ocupRec.slice() });
    /* o melhor que a fase 1 conseguiu, mesmo sem chegar a zero */
    let pisoE = null, pisoCusto = Infinity;

    while (Date.now() - t0 < limiteMs) {
      reinicios++;
      const fimFase1 = Math.min(t0 + limiteMs, Date.now() + limiteMs * fracaoFase1 / 2);

      /* ---- fase 1: achar uma grade que VALHA ---- */
      C.pesos = soDuras;
      const E = criarEstado(C, rnd);
      const r1 = recozer(C, E, rnd, fimFase1,
        opcoes.passosPorReinicio || 400000, Math.max(50, custoTotal(C, E) / 40), 0.4);
      iteracoes += r1.iteracoes;
      if (r1.custo < pisoCusto) { pisoCusto = r1.custo; pisoE = copiar(r1.melhor); }

      /* ⚠️ COM FIXOS, ZERO PODE SER INALCANÇÁVEL — e esse é o caminho
       * NORMAL da edição manual, não uma borda. A troca da tela é livre
       * (decisão da SME): o gestor move uma aula, o choque é marcado em
       * vermelho, e ele clica em "Reacomodar o resto" justamente para o
       * programa arrumar o resto em volta. As duas pontas que ele mexeu
       * estão FIXAS, então a violação dura que ele criou não sai do lugar.
       *
       * Exigir `custo === 0` aqui fazia a fase 1 reiniciar até o fim do
       * tempo, a fase 2 nunca rodar e o `melhor` cair no último recurso,
       * `criarEstado` — um estado SORTEADO. Medido em 2026-12-01, numa
       * escola de 12 turmas com UM choque congelado: voltavam 34 violações
       * duras e 29 conflitos onde o gestor havia criado 1, com a grade dele
       * embaralhada. Ele clicava para consertar um conflito e perdia o
       * horário inteiro.
       *
       * Por isso: insiste em achar zero até METADE do orçamento e, passado
       * isso, melhora o MELHOR que a fase 1 conseguiu. 🚫 Não volte ao
       * `continue` seco, e 🚫 não conte com `criarEstado` como reserva: um
       * sorteio nunca é resposta para quem já tinha uma grade. */
      const insistir = r1.custo !== 0 && Date.now() - t0 < limiteMs * 0.5;
      if (insistir) continue;

      const Eok = copiar(r1.custo === 0 ? r1.melhor : pisoE);
      /* ⚠️ O aviso da 1ª VÁLIDA só vale quando ela É válida: com fixo em
       * choque não há grade válida, e anunciar uma seria mentir à tela. */
      if (valida === null && r1.custo === 0) { valida = Eok; msValida = Date.now() - t0;
        historico.push({ ms: msValida, custo: null, duras: 0 });
        /* ⚠️ O aviso da 1ª VÁLIDA é o que a tela precisa dizer primeiro: dali
         * em diante existe uma grade que serve, e o resto do tempo é só
         * melhora. Sem ele a pessoa olha uma barra girando sem saber se o
         * solver já tem algo ou se está procurando o impossível. */
        if (opcoes.aoAvancar) opcoes.aoAvancar({ fase: 'valida', ms: msValida, custo: null, duras: 0 });
      }

      /* ---- fase 2: a partir dela, melhorar sem desfazer ---- */
      C.pesos = pesosFinais;
      const r2 = recozer(C, Eok, rnd, t0 + limiteMs, opcoes.passosPorReinicio || 400000,
        Math.max(20, custoTotal(C, Eok) / 25), 0.3);
      iteracoes += r2.iteracoes;
      if (r2.custo < melhorCusto) {
        melhorCusto = r2.custo; melhor = r2.melhor;
        const d = violacoesDuras(C, melhor);
        historico.push({ ms: Date.now() - t0, custo: melhorCusto, duras: d });
        if (opcoes.aoAvancar) opcoes.aoAvancar({ fase: 'melhora', ms: Date.now() - t0, custo: melhorCusto, duras: d });
      }
      if (melhorCusto === 0) break;
    }

    C.pesos = pesosFinais;
    if (!melhor) melhor = valida || pisoE || criarEstado(C, rnd);
    const duras = violacoesDuras(C, melhor);
    /* o custo relatado é o das SUAVES: o duro, em 1e6, só atrapalharia a leitura */
    const custoSuave = duras === 0 && melhorCusto < 1e6 ? melhorCusto : custoTotal(C, melhor) % 1e6;
    if (historico.length && historico[0].custo === null) historico[0].custo = custoSuave;

    return { C, estado: melhor, custo: custoSuave, duras,
             valida: duras === 0, ms: Date.now() - t0,
             iteracoes, reinicios, historico };
  }

  const API = { montar, preparar, custoTotal, violacoesDuras, PESOS, QUEREM_DUPLA };
  raiz.MapaHorarioSolver = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof self !== 'undefined' ? self : (typeof window !== 'undefined' ? window : globalThis));
