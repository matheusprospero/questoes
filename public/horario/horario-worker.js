'use strict';
/* =====================================================================
 * horario-worker.js  —  o solver da grade rodando FORA da thread da tela
 *
 * ⚠️ POR QUE UM WORKER, e não a própria página: o recozimento roda por 10 a
 * 60 segundos em laço fechado. Na thread da interface isso congela a tela
 * inteira — nem o botão de cancelar responderia —, e o navegador acaba
 * oferecendo "fechar a página que não responde". No Worker a página continua
 * viva, mostra o progresso e pode cancelar.
 * ⚠️ "Rodar na web" não é "rodar no servidor": isto executa na máquina de
 * quem monta a grade, e nada do que está aqui vai a servidor nenhum.
 *
 * ⚠️ `self.window = self` NÃO é gambiarra, é a ponte mínima: o
 * `atribuicao-regra.js` (a regra única de saldo, usada por nove telas)
 * escreve `window.MapaAtribuicao` direto, e num Worker `window` não existe.
 * 🚫 Não "conserte" isso mexendo no `atribuicao-regra.js`: ele é carregado
 * por nove telas, e o alvo global dele não é assunto do horário. O que falta
 * de verdade aqui é o `MapaUnidades`, que o Worker não carrega — e os dois
 * módulos já tratam a ausência dele devolvendo o nome cru.
 * ===================================================================== */

self.window = self;

/* ⚠️ `?local=1` é o modo SEM a base do GPR (a planilha das escolas
 * particulares, em outra plataforma): a escola chega como `registros`
 * prontos, e as duas regras da rede (`turmas-rede.js`, `atribuicao-regra.js`)
 * nem existem lá — carregá-las daria 404 e derrubaria o Worker. */
const LOCAL = /[?&]local=1\b/.test(self.location.search);
if (!LOCAL) importScripts('turmas-rede.js', 'atribuicao-regra.js');
importScripts(
  'horario-regra.js',
  'horario-viabilidade.js',
  'horario-solver.js',
  'horario-auditoria.js'
);

const HR = self.MapaHorario;
const HV = self.MapaHorarioViabilidade;
const HS = self.MapaHorarioSolver;
const HA = self.MapaHorarioAuditoria;

if (!LOCAL) HR.usarRegras({ TR: self.MapaTurmasRede, AT: self.MapaAtribuicao });

/* A grade viaja como NÚMEROS, não como objetos: um Int32Array por cópia
 * estruturada é barato, e a tela remonta os rótulos com as listas que já
 * recebeu. 🚫 Não mande o contexto `C` inteiro: ele tem os Int32Array de
 * ocupação e cresce com o quadrado do tamanho da escola. */
/* o tamanho de cada faixa do dia, como dado puro (ver o comentário em
 * `resposta`). Matriz antiga, sem faixa de tamanho próprio, devolve o PD em
 * todas — que é o comportamento de sempre. */
function posPorTurno(m) {
  const o = {};
  for (const tn of (m.turnos || ['M']))
    o[tn] = m.posicoesDoTurno ? m.posicoesDoTurno(tn) : m.posicoesPorDia;
  return o;
}

function resposta(e, r) {
  const C = r.C, E = r.estado;
  return {
    tipo: 'pronto',
    valida: r.valida, duras: r.duras, custo: r.custo, ms: r.ms,
    iteracoes: r.iteracoes, reinicios: r.reinicios, historico: r.historico,
    /* a auditoria roda AQUI porque é aqui que está o contexto do solver */
    auditoria: HA.auditar(C, E),
    matriz: {
      dias: C.matriz.dias, turnos: C.matriz.turnos || ['M'],
      nDias: C.matriz.nDias || C.matriz.dias.length,
      periodos: C.D, posicoesPorDia: C.PD, slots: C.S,
      recreioApos: C.matriz.recreioApos,
      /* ⚠️ O TAMANHO DE CADA FAIXA viaja como DADO: a matriz atravessa por
       * cópia estruturada e perde os métodos, e sem este mapa a tela
       * desenharia todas as faixas com o tamanho da MAIOR — horário que não
       * existe na folha da Etapa integral. */
      posicoesPorTurno: posPorTurno(C.matriz)
    },
    turmas: C.turmas.map(t => ({ id: t.id, turno: t.turno, segmento: t.segmento,
                                 posicoes: t.posicoes, porDia: t.porDia || null,
                                 infantil: t.infantil })),
    professores: C.professores.map((p, i) => ({
      id: p.id, nome: p.nome || p.id, ehRegente: !!p.ehRegente,
      carga: C.cargaProf[i], pisoDia: C.pisoDia[i]
    })),
    aulas: C.aulas.map(a => ({ turma: a.turma, disciplina: a.disciplina, prof: a.prof })),
    aulaProf: Array.from(C.aulaProf),
    grade: Array.from(E.grade),
    ocupProf: Array.from(E.ocupProf)
  };
}

/* ⚠️ A grade que volta da tela é só o vetor turma × slot. O estado do solver
 * tem mais duas contagens derivadas (professor e recurso ocupados), e é delas
 * que a auditoria tira conflito e disponibilidade — por isso elas são
 * RECONSTRUÍDAS aqui, nunca recebidas prontas: um vetor desatualizado vindo
 * da tela faria a conferência mentir sem erro nenhum. */
function estadoDaGrade(C, bruta) {
  const grade = new Int32Array(C.nT * C.S).fill(-1);
  const ocupProf = new Int32Array(C.nP * C.S);
  const ocupRec = new Int32Array(C.nR * C.S);
  for (let t = 0; t < C.nT; t++) for (const s of C.turmaSlots[t]) {
    const a = bruta && bruta[t * C.S + s] != null ? bruta[t * C.S + s] : -1;
    if (!(a >= 0) || a >= C.A) continue;
    grade[t * C.S + s] = a;
    if (C.aulaProf[a] >= 0) ocupProf[C.aulaProf[a] * C.S + s]++;
    if (C.aulaRec[a] >= 0) ocupRec[C.aulaRec[a] * C.S + s]++;
  }
  /* ⚠️ Aula que estava num horário que deixou de existir no dia da turma
   * (a grade guardada ANTES de a turma de PEB I de 28 aulas ganhar o dia de
   * 6, 5, 6, 5 e 6) não pode sumir: vai para um horário vago dela. */
  const posta = new Uint8Array(C.A);
  for (let i = 0; i < grade.length; i++) if (grade[i] >= 0) posta[grade[i]] = 1;
  for (let a = 0; a < C.A; a++) {
    if (posta[a]) continue;
    const t = C.aulaTurma[a];
    const s = C.turmaSlots[t].find(x => grade[t * C.S + x] < 0);
    if (s === undefined) continue;
    grade[t * C.S + s] = a; posta[a] = 1;
    if (C.aulaProf[a] >= 0) ocupProf[C.aulaProf[a] * C.S + s]++;
    if (C.aulaRec[a] >= 0) ocupRec[C.aulaRec[a] * C.S + s]++;
  }
  return { grade, ocupProf, ocupRec };
}

/* ⚠️ A GRADE GUARDADA FORA DESTA SESSÃO viaja pelo SENTIDO, não pelo índice
 * da aula (desde 2026-12-04, quando a grade confirmada passou a ir ao banco).
 * O índice da aula é a ordem em que as linhas da base chegaram, e a base é
 * lida de novo a cada 10 minutos, ordenada só pela unidade: dentro da escola
 * a ordem pode mudar, e a mesma posição passaria a apontar para a aula de
 * OUTRA disciplina — ou de outra turma — sem erro nenhum. Cada célula guarda
 * então (turma, horário, disciplina, professor), e aqui ela é casada de volta
 * com uma aula daquela turma: primeiro com a mesma disciplina e o mesmo
 * professor, depois só com a mesma disciplina.
 * ⚠️ O que a base mudou desde então NÃO some: aula que não acha célula vai
 * para um horário vago da própria turma, e a conta volta em `reposicionadas`
 * para a tela dizer. Turma que deixou de existir perde as células dela, e
 * elas entram na mesma conta. */
function gradeDeSemantica(C, sem) {
  const grade = new Int32Array(C.nT * C.S).fill(-1);
  const usada = new Uint8Array(C.A);
  const porChave = new Map(), porDisc = new Map();
  const pega = (mapa, k) => {
    const l = mapa.get(k);
    while (l && l.length) { const a = l.pop(); if (!usada[a]) return a; }
    return -1;
  };
  for (let a = C.A - 1; a >= 0; a--) {
    const t = C.aulaTurma[a], au = C.aulas[a];
    const k1 = t + '|' + au.disciplina + '|' + (au.prof || ''), k2 = t + '|' + au.disciplina;
    if (!porChave.has(k1)) porChave.set(k1, []);
    if (!porDisc.has(k2)) porDisc.set(k2, []);
    porChave.get(k1).push(a); porDisc.get(k2).push(a);
  }
  const slotsDe = C.turmaSlots.map(l => new Set(l));
  /* `reposicionadas`: aula que não achou a célula dela e foi para um horário
   * vago. `outroProfessor`: achou o lugar pela disciplina, mas o professor
   * na base já não é o mesmo. As duas não se somam: são perguntas
   * diferentes. */
  let reposicionadas = 0, outroProfessor = 0;
  for (const c of (sem && sem.celulas) || []) {
    const t = C.iTurma.get(c[0]), s = c[1];
    if (t === undefined || !slotsDe[t].has(s) || grade[t * C.S + s] >= 0) continue;
    let a = pega(porChave, t + '|' + c[2] + '|' + (c[3] || ''));
    if (a < 0) { a = pega(porDisc, t + '|' + c[2]); if (a >= 0) outroProfessor++; }
    if (a < 0) continue;
    grade[t * C.S + s] = a; usada[a] = 1;
  }
  for (let a = 0; a < C.A; a++) {
    if (usada[a]) continue;
    const t = C.aulaTurma[a];
    const s = C.turmaSlots[t].find(x => grade[t * C.S + x] < 0);
    if (s === undefined) continue;
    grade[t * C.S + s] = a; usada[a] = 1; reposicionadas++;
  }
  return { grade, reposicionadas, outroProfessor };
}

self.onmessage = function (ev) {
  const m = ev.data || {};
  if (m.tipo !== 'montar') return;
  try {
    /* `registros` prontos (planilha) ou `linhas` da base `turmas` (GPR) */
    const escola = Array.isArray(m.registros)
      ? HR.escolaDeRegistrosCompleta(m.registros, { posicoesPorDia: m.posicoesPorDia || null })
      : HR.escolaDeLinhas(m.linhas, {
          posicoesPorDia: m.posicoesPorDia || null,
          comNome: !!m.comNome
        });
    /* ⚠️ A disponibilidade entra DEPOIS de montar e ANTES do verificador:
     * ela é justamente uma das coisas que o verificador mede (carga do
     * professor × horários que sobraram), e aplicá-la depois faria ele
     * aprovar o que o solver não consegue. */
    HR.aplicarDisponibilidade(escola, m.marcacoes);
    /* ⚠️ E o que o professor já tem em OUTRA escola que confirmou o horário
     * (desde 2026-12-04): também é proibido, também entra antes do
     * verificador. Ver `aplicarOcupacaoExterna`. */
    HR.aplicarOcupacaoExterna(escola, m.ocupacaoExterna);
    /* ⚠️ E a SUGESTÃO das outras unidades (rodada da Secretaria): só
     * "prefere não", nunca barreira, e DEPOIS da ocupação confirmada. */
    HR.aplicarOcupacaoSugerida(escola, m.ocupacaoSugerida);
    /* ⚠️ E o DESLOCAMENTO entre unidades, por último, porque olha as duas:
     * a aula de trânsito, a volta à mesma unidade e o "vai e volta". */
    HR.aplicarDeslocamento(escola);

    self.postMessage({
      tipo: 'escola',
      turmas: escola.turmas.length, aulas: escola.aulas.length,
      professores: escola.professores.length, semDono: escola.semDono,
      turnos: escola.matriz.turnos, posicoesPorDia: escola.posicoesPorDia,
      fora: escola.fora,
      avisoDisponibilidade: escola.avisoDisponibilidade || null,
      ocupacaoExterna: escola.ocupacaoExterna || null,
      ocupacaoSugerida: escola.ocupacaoSugerida || null,
      deslocamento: escola.deslocamento || null,
      /* ⚠️ A LISTA de professores vai junto, e é o que a tela de
       * disponibilidade precisa: ela existe só aqui dentro, porque a base
       * `turmas` chega como linhas soltas e quem as agrupa é a regra.
       * `aulas` é a jornada NESTA escola — o denominador da conta "cabe?". */
      /* ⚠️ `turmas` nesta mensagem já é o NÚMERO de turmas, e a tela o
       * escreve no resumo ("4 turmas em M + T"). Os ids vão num campo
       * PRÓPRIO — sobrescrever o outro fez o resumo sair com a lista inteira
       * e quebrou a retomada, sem erro nenhum. */
      turmasIds: escola.turmas.map(t => t.id),
      lista: escola.professores.map(p => ({
        id: p.id, nome: p.nome, aulas: p.jornadaNaEscola,
        ehRegente: p.ehRegente, turmaFixa: p.turmaFixa
      })),
      matriz: { dias: escola.matriz.dias, turnos: escola.matriz.turnos,
                nDias: escola.matriz.nDias,
                posicoesPorDia: escola.matriz.posicoesPorDia,
                posicoesPorTurno: posPorTurno(escola.matriz),
                recreioApos: escola.matriz.recreioApos, slots: escola.matriz.slots }
    });

    /* ⚠️ "Só montar" existe para a tela poder mostrar os professores ANTES de
     * gerar: a disponibilidade se marca sobre a escola montada, e montar
     * custa milissegundos enquanto o solver custa o tempo de busca inteiro.
     * 🚫 Não rode o verificador aqui: marcar o primeiro professor deixaria a
     * tela dizendo "impossível" enquanto a pessoa ainda está marcando os
     * outros — a conta que ela precisa ver enquanto marca é a aritmética da
     * própria tela, não o veredicto. */
    if (m.soEscola) { self.postMessage({ tipo: 'fim' }); return; }

    /* ⚠️ "Conferir" é a EDIÇÃO MANUAL (desde 2026-12-01): a tela mandou uma
     * grade que o gestor mexeu à mão e quer saber se ela continua válida e
     * ONDE está cada problema. Quem responde é a MESMA auditoria do fim de
     * toda geração — 🚫 não reconte conflito dentro da tela: duas réguas
     * divergem na primeira correção, e a célula passaria a acender sem o
     * número subir. O solver não é chamado: conferir é barato, e a pessoa
     * está arrastando cartão. */
    if (m.tipo2 === 'conferir' || m.conferir) {
      const C = HS.preparar(escola, {
        tetoJanelas: m.tetoJanelas, minimoPorDia: m.minimoPorDia,
        minimoPorPeriodo: m.minimoPorPeriodo, folgaComparecimentos: m.folgaComparecimentos
      });
      const vinda = m.gradeSemantica ? gradeDeSemantica(C, m.gradeSemantica)
                                     : { grade: m.grade, reposicionadas: 0, outroProfessor: 0 };
      const E = estadoDaGrade(C, vinda.grade);
      /* ⚠️ O pacote INTEIRO vai junto, não só a auditoria: é o que deixa a
       * tela RETOMAR a grade que ficou no navegador sem rodar o solver de
       * novo. Rodar o solver para mostrar uma grade que já existe seria
       * esperar dez segundos para ver o que já estava pronto — e, pior, o
       * resultado seria OUTRA grade. */
      const pac = resposta(escola, { C, estado: E, valida: null, duras: null,
        custo: null, ms: 0, iteracoes: 0, reinicios: 0, historico: [] });
      pac.tipo = 'conferencia';
      pac.reposicionadas = vinda.reposicionadas;
      pac.outroProfessor = vinda.outroProfessor;
      self.postMessage(pac);
      self.postMessage({ tipo: 'fim' });
      return;
    }

    /* ⚠️ O VERIFICADOR VEM PRIMEIRO, e isso é a peça central deste projeto:
     * ele prova a impossibilidade por CONTAGEM, em milissegundos, e NOMEIA a
     * causa. O solver que roda por horas está procurando grade que não
     * existe. 🚫 Não chame o solver antes dele. */
    const v = HV.verificar(escola);
    self.postMessage({ tipo: 'verificacao', veredicto: v.veredicto,
                       impossiveis: v.impossiveis, avisos: v.avisos, medidas: v.medidas });
    if (v.veredicto === 'impossivel') { self.postMessage({ tipo: 'fim' }); return; }

    const r = HS.montar(escola, {
      /* o que o gestor fixou à mão não se move: o solver reorganiza o resto */
      fixos: m.fixos || null,
      limiteMs: m.limiteMs || 15000,
      tetoJanelas: m.tetoJanelas,
      minimoPorDia: m.minimoPorDia,
      minimoPorPeriodo: m.minimoPorPeriodo,
      folgaComparecimentos: m.folgaComparecimentos,
      semente: m.semente || 12345,
      aoAvancar: info => self.postMessage({ tipo: 'progresso', ...info })
    });
    self.postMessage(resposta(escola, r));
  } catch (err) {
    self.postMessage({ tipo: 'erro', mensagem: String(err && err.message || err) });
  }
};
