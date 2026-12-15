'use strict';
/* =====================================================================
 * horario-viabilidade.js  —  o verificador de viabilidade: prova a impossibilidade por CONTAGEM
 *
 * ⚠️ ESTE ARQUIVO MORA NA RAIZ, e não em `tools/`, porque ele é LIDO PELA
 * TELA: `tools/` não vai ao ar (a publicação é por inclusão, §9 do
 * CLAUDE.md), e a tela do horário precisa exatamente desta regra. As
 * ferramentas de medição (`tools/horario/`) carregam ESTE arquivo.
 * 🚫 Não faça uma segunda cópia para a tela: a grade que a escola vê e a
 * grade que a medição aprova têm de ser a MESMA, e duas cópias divergiriam
 * na primeira correção feita numa delas.
 *
 * Serve aos dois mundos: `window.MapaHorarioViabilidade` no navegador (e no Web
 * Worker, via `self`) e `module.exports` no Node.
 * ===================================================================== */
(function (raiz) {
  /* ====================================================================
   *
   * Responde "esta grade é POSSÍVEL?" antes de tentar montá-la, e NOMEIA
   * o culpado quando não é. É contagem, não busca: custa milissegundos.
   *
   * ⚠️ É esta peça que evita o solver "rodando por horas". Quando um solver
   * de horário demora horas, quase sempre o problema ficou insatisfazível e
   * ele está procurando uma solução que não existe. Nenhuma das contas
   * abaixo é busca: são condições NECESSÁRIAS de capacidade (contagem e
   * condição de Hall), e qualquer uma violada prova a impossibilidade.
   *
   * 🚫 O contrário NÃO vale: passar em todas não prova que a grade existe.
   * Dizer "é possível" quando é só "não achei prova do contrário" seria
   * mentir com cara de certeza — por isso o veredicto é 'impossivel' ou
   * 'sem impedimento', nunca 'possível'.
   * ===================================================================== */

  function slotsDisponiveis(prof, matriz) {
    return prof.disponivel ? prof.disponivel : null; // null = todos
  }
  function cabeEm(prof, slot) {
    return !prof.disponivel || prof.disponivel.has(slot);
  }
  function quantosEm(prof, matriz, conjunto) {
    if (!prof.disponivel) return conjunto.length;
    let n = 0;
    for (const s of conjunto) if (prof.disponivel.has(s)) n++;
    return n;
  }

  /* Todos os subconjuntos não vazios de dias. Com 5 dias são 31 — barato,
   * e é o que pega o impedimento de GRUPO, que a conta por professor não vê
   * (três professores que só podem segunda e terça, cada um dentro do seu
   * limite, estourando a capacidade dos dois dias somados). */
  function subconjuntosDeDias(nDias) {
    const out = [];
    for (let m = 1; m < (1 << nDias); m++) {
      const dias = [];
      for (let d = 0; d < nDias; d++) if (m & (1 << d)) dias.push(d);
      out.push(dias);
    }
    return out;
  }

  /* ⚠️ Com dois turnos o conjunto certo é o de PERÍODOS (dia × turno), não o
   * de dias de calendário: um professor pode estar disponível só de manhã, e
   * juntar manhã e tarde do mesmo dia num item esconderia exatamente isso.
   * Com 10 períodos são 1023 subconjuntos, ainda barato (medido em ~1 ms).
   * 🚫 Não volte a varrer dias de calendário quando a escola tem turnos. */
  function periodosDaMatriz(matriz) {
    return matriz.periodos || matriz.dias.length;
  }
  function nomeDoPeriodo(matriz, d) {
    const nd = matriz.nDias || matriz.dias.length;
    const tn = matriz.turnoDoPeriodo ? matriz.turnoDoPeriodo(d) : null;
    const dia = matriz.dias[d % nd];
    return (matriz.turnos && matriz.turnos.length > 1 && tn) ? `${tn}\u00b7${dia}` : dia;
  }
  /* Os slots da turma: os do turno dela, ou a semana inteira quando a matriz
   * tem um turno só. É este número que diz se o quadro cabe — com dois turnos,
   * comparar contra `matriz.slots` (60) nunca acusaria turma estourada, e
   * ainda desligaria o "a turma não pode ter buraco", que vale só na turma
   * SATURADA. */
  /* ⚠️ OS HORÁRIOS QUE EXISTEM DE VERDADE. Com faixas de tamanhos
   * diferentes (Etapa integral: 5 de manhã, 2 no intermediário, 4 à tarde) a
   * matriz tem 75 posições e 55 horários. Medir capacidade contra
   * `matriz.slots` aprovaria carga que não cabe — e aprovar o impossível é
   * o erro que este verificador existe para não cometer. */
  function slotsReais(matriz) {
    const v = new Set();
    if (!matriz.slotsDoTurno || !(matriz.turnos || []).length) {
      for (let s = 0; s < matriz.slots; s++) v.add(s);
      return v;
    }
    for (const tn of matriz.turnos) for (const s of matriz.slotsDoTurno(tn)) v.add(s);
    return v;
  }

  function slotsDaTurma(t, matriz) {
    if (t.turno && matriz.slotsDoTurno && (matriz.turnos || []).includes(t.turno)) {
      return matriz.slotsDoTurno(t.turno, t.posicoes, t.porDia);
    }
    return Array.from({ length: matriz.slots }, (_, i) => i);
  }

  /* =====================================================================
   * A PENEIRA. Um impedimento só aparece por vários caminhos: a sexta que
   * não fecha reaparece nos 16 conjuntos de dias que a contêm e nos 6
   * horários dela. Despejar 23 linhas para uma causa só é ruído, e aviso
   * ruidoso é aviso que as pessoas aprendem a ignorar — o pior estado
   * possível para um alerta. Esta função reduz à CAUSA MÍNIMA:
   *
   *   · entre os conjuntos de dias que falham, só os MINIMAIS (se a sexta
   *     sozinha já falha, não se diz "de segunda a sexta");
   *   · o horário solto é engolido pelo conjunto de dias que o explica;
   *   · o conjunto de dias é engolido quando a falta de um PROFESSOR
   *     nomeado já responde pelo déficit inteiro — nomear a pessoa é mais
   *     acionável que nomear o dia.
   *
   * 🚫 Ela nunca descarta um impedimento sem que OUTRO, já listado,
   * explique o mesmo déficit. Peneira que esconde causa transforma
   * "impossível por X" em "impossível", e aí a pessoa não tem o que
   * consertar.
   * ===================================================================== */
  function peneirar(impossiveis) {
    const grupos = impossiveis.filter(a => a.tipo === 'capacidade_do_grupo_de_dias');
    const individuais = impossiveis.filter(a => a.tipo === 'professor_sem_horario');
    const faltaIndividual = individuais.reduce((acc, a) => acc + a.deficit, 0);

    const ehSubconjunto = (a, b) => a.every(x => b.includes(x));
    const minimais = grupos.filter(g =>
      !grupos.some(o => o !== g && o.dias.length < g.dias.length && ehSubconjunto(o.dias, g.dias)));

    /* O grupo cujo déficit a falta individual já explica é consequência. */
    const gruposUteis = minimais.filter(g => g.deficit > faltaIndividual);
    const diasExplicados = new Set(gruposUteis.flatMap(g => g.dias));

    const vistos = new Set();
    const out = [];
    for (const a of impossiveis) {
      if (a.tipo === 'capacidade_do_grupo_de_dias' && !gruposUteis.includes(a)) continue;
      if (a.tipo === 'poucos_professores_no_horario' && a.dias.some(d => diasExplicados.has(d))) continue;
      const k = `${a.tipo}|${a.quem}`;
      if (vistos.has(k)) continue;
      vistos.add(k);
      out.push(a);
    }
    /* Ordem: o que nomeia pessoa primeiro, depois turma, depois dia. */
    const peso = { professor_sem_horario: 0, disciplina_nao_cabe_na_semana: 0.5,
                   turma_estoura_matriz: 1, turma_sem_professor_no_horario: 2,
                   recurso_estourado: 3, recurso_estourado_no_grupo_de_dias: 4,
                   capacidade_do_grupo_de_dias: 5, poucos_professores_no_horario: 6 };
    return out.sort((a, b) => (peso[a.tipo] ?? 9) - (peso[b.tipo] ?? 9));
  }

  function verificar(escola) {
    const { matriz, turmas, professores, aulas, recursos } = escola;
    const achados = [];
    const prof = new Map(professores.map(p => [p.id, p]));

    const aulasDe = new Map();
    for (const p of professores) aulasDe.set(p.id, []);
    for (const a of aulas) if (a.prof) aulasDe.get(a.prof).push(a);
    /* ⚠️ Aulas SEM PROFESSOR (o saldo da atribuição) ocupam posição da
     * turma mas não exigem professor disponível. Elas afrouxam o problema,
     * e ignorá-las faria o verificador declarar impossível o que é
     * possível — o erro mais caro aqui, porque ele para o solver antes de
     * tentar. */
    const semProfDaTurma = new Map(turmas.map(t => [t.id, 0]));
    for (const a of aulas) if (!a.prof) semProfDaTurma.set(a.turma, semProfDaTurma.get(a.turma) + 1);

    const REAIS = slotsReais(matriz);
    /* (a) O quadro da turma cabe na matriz?
     * ⚠️ A demanda é contada pelas AULAS QUE EXISTEM, nunca pelo `quadro`
     * declarado da turma. Medido em 2026-11-30: com uma turma de 23 aulas num
     * turno de 30 horários — o normal fora do Fundamental —, o `quadro` ainda
     * dizia 30, e o verificador declarou IMPOSSÍVEL uma grade que o solver
     * montou em seguida. É o pior defeito que ele pode ter, porque para o
     * solver antes de tentar. O quadro é a intenção; as aulas são o estado. */
    const aulasDaTurma = new Map(turmas.map(t => [t.id, 0]));
    for (const a of aulas) aulasDaTurma.set(a.turma, (aulasDaTurma.get(a.turma) || 0) + 1);

    for (const t of turmas) {
      const soma = aulasDaTurma.get(t.id) || 0;
      t._slots = new Set(slotsDaTurma(t, matriz));
      const cabem = t._slots.size;
      if (soma > cabem) {
        achados.push({ tipo: 'turma_estoura_matriz', quem: t.id, severidade: 'impossivel',
          texto: `A turma ${t.id} tem ${soma} aulas e o turno dela tem ${cabem} posições — ${soma - cabem} aula(s) sem onde caber.` });
      }
      t._saturada = soma === cabem;   // só então "a turma não pode ter buraco"
      t._demanda = soma;
      t._cabem = cabem;
    }

    /* (a2) A disciplina cabe na semana?
     * ⚠️ Esta checagem nasceu certa e com a RÉGUA ERRADA, e isso é pior que
     * não existir. Ela usava teto fixo de 2 aulas por dia; o solver usa
     * `max(2, ceil(qtd/dias))`, que por construção nunca torna nada
     * impossível. Ou seja: ela provava impossibilidade com uma regra que o
     * solver não tem — o mesmo defeito, na mesma semana, da demanda contada
     * pelo quadro em vez das aulas. Medido em 2026-11-30 com o relatório real
     * da José Delibo: ela reprovou a escola por causa do 4º B da tarde, cujo
     * regente está AFASTADO sem substituto — a sala está no saldo, as 19
     * aulas não têm professor, e aula sem professor nem emenda nem conflita.
     * 🚫 Nenhuma checagem daqui pode ser mais apertada que o solver: o preço é
     * mandar a escola embora dizendo que a grade não existe.
     *
     * A régua verdadeira tem duas partes, as duas por DIA:
     *   - o teto da disciplina na turma: `max(2, ceil(qtd/dias))`;
     *   - três aulas seguidas do MESMO professor são proibidas (salvo o
     *     regente), e num bloco de `b` posições isso deixa no máximo
     *     `ceil(2b/3)` aulas dele.
     * O regente da turma é isento das duas, e a aula SEM professor é isenta
     * da segunda — ninguém emenda com ninguém. */
    const nDiasCal = matriz.nDias || matriz.dias.length;
    const PD = matriz.posicoesPorDia;
    const semTres = (matriz.blocos || [[...Array(PD).keys()]])
      .reduce((acc, b) => acc + Math.ceil((2 * b.length) / 3), 0);

    const regenteDaTurma = new Map();
    for (const p of professores) if (p.turmaFixa) regenteDaTurma.set(p.turmaFixa, p.id);
    const regenciaDaTurma = new Map(turmas.map(t => [t.id, t.regencia || null]));

    const porTurmaDisc = new Map();
    for (const a of aulas) {
      const k = a.turma + '\u0000' + a.disciplina;
      if (!porTurmaDisc.has(k)) porTurmaDisc.set(k, { n: 0, comProf: 0, doRegente: false });
      const g = porTurmaDisc.get(k);
      g.n++;
      if (a.prof) g.comProf++;
      if (a.prof && regenteDaTurma.get(a.turma) === a.prof) g.doRegente = true;
    }
    for (const [k, g] of porTurmaDisc) {
      const [turma, disc] = k.split('\u0000');
      /* isento: o que o regente da turma dá, e a regência declarada da turma
       * (que continua sendo regência mesmo com a sala no saldo) */
      if (g.doRegente || regenciaDaTurma.get(turma) === disc) continue;
      const tetoDisc = Math.max(2, Math.ceil(g.n / nDiasCal));
      /* a trava das três seguidas só vale para a parte que TEM professor */
      const porDia = g.comProf > 0 ? Math.min(tetoDisc, semTres) : Math.min(tetoDisc, PD);
      const teto = porDia * nDiasCal;
      if (g.n > teto) {
        achados.push({ tipo: 'disciplina_nao_cabe_na_semana', quem: `${turma} \u00b7 ${disc}`, severidade: 'impossivel',
          texto: `A turma ${turma} tem ${g.n} aulas de ${disc} na semana e no m\u00e1ximo ${porDia} por dia cabem (teto da disciplina ${tetoDisc}, e sem tr\u00eas seguidas do mesmo professor cabem ${semTres}) \u2014 o teto \u00e9 ${teto}. Se quem d\u00e1 essa disciplina \u00e9 o regente da turma, ele precisa estar marcado como tal.` });
      } else if (g.n > teto * 0.9) {
        achados.push({ tipo: 'disciplina_no_limite', quem: `${turma} \u00b7 ${disc}`, severidade: 'aviso',
          texto: `${turma} tem ${g.n} aulas de ${disc} para um teto de ${teto} na semana: folga de ${teto - g.n}. Se essa disciplina \u00e9 a reg\u00eancia da turma, confira se o regente est\u00e1 marcado \u2014 sem isso ela disputa espa\u00e7o como disciplina de especialista.` });
      }
    }

    /* (b) O professor tem horário disponível para a carga dele? */
    for (const p of professores) {
      const carga = aulasDe.get(p.id).length;
      if (!carga) continue;
      const livres = p.disponivel ? p.disponivel.size : REAIS.size;
      if (carga > livres) {
        achados.push({ tipo: 'professor_sem_horario', quem: p.id, deficit: carga - livres, severidade: 'impossivel',
          texto: `${p.id} tem ${carga} aulas atribuídas nesta escola e disponibilidade em ${livres} horário(s) — faltam ${carga - livres}.` });
      } else if (livres - carga <= 1 && carga > 1) {
        achados.push({ tipo: 'professor_no_limite', quem: p.id, severidade: 'aviso',
          texto: `${p.id} tem ${carga} aulas em ${livres} horários disponíveis: folga de ${livres - carga}. Qualquer outra restrição aqui torna a grade impossível.` });
      }
    }

    /* (c) Em cada horário, cada turma tem ALGUM professor seu disponível?
     * E há professores suficientes para todas as turmas ao mesmo tempo? */
    const profDaTurma = new Map(turmas.map(t => [t.id, new Set()]));
    for (const a of aulas) if (a.prof) profDaTurma.get(a.turma).add(a.prof);

    /* ⚠️ SÓ AS TURMAS DAQUELE HORÁRIO, e isto era um defeito ANTERIOR às
     * faixas: a varredura cobrava de TODA turma saturada um professor
     * disponível em TODO horário da semana. Numa escola de dois turnos, uma
     * turma da manhã cujo regente está marcado "não pode" à tarde — que é
     * exatamente o que o painel de disponibilidade serve para dizer — saía
     * "impossível" num horário em que ela nem existe. Com faixas de tamanhos
     * diferentes isso passaria a acontecer sempre, porque a posição que não
     * existe na faixa é indisponível para todo mundo.
     * 🚫 Não volte a varrer `turmas` inteira aqui. */
    for (const s of REAIS) {
      const daFaixa = turmas.filter(t => !t._slots || t._slots.has(s));
      for (const t of daFaixa) {
        if (!t._saturada) continue;
        /* turma com aula de saldo sempre tem o que pôr naquele horário */
        if (semProfDaTurma.get(t.id) > 0) continue;
        const temAlguem = [...profDaTurma.get(t.id)].some(id => cabeEm(prof.get(id), s));
        if (!temAlguem) {
          achados.push({ tipo: 'turma_sem_professor_no_horario', quem: `${t.id} @ ${matriz.nome(s)}`, severidade: 'impossivel',
            texto: `Nenhum professor da turma ${t.id} está disponível em ${matriz.nome(s)}, e o quadro dela ocupa a semana inteira — esse horário ficaria vazio.` });
        }
      }
      const disponiveis = professores.filter(p => aulasDe.get(p.id).length && cabeEm(p, s)).length;
      const precisam = daFaixa.filter(t => t._saturada && semProfDaTurma.get(t.id) === 0).length;
      if (disponiveis < precisam) {
        achados.push({ tipo: 'poucos_professores_no_horario', quem: matriz.nome(s), dias: [matriz.dia(s)], severidade: 'impossivel',
          texto: `Em ${matriz.nome(s)} há ${precisam} turmas que precisam de aula e apenas ${disponiveis} professor(es) disponível(is).` });
      }
    }

    /* (d) Capacidade por CONJUNTO de dias (condição de Hall).
     * É o impedimento de grupo: cada professor cobre no máximo um horário
     * por vez, então a soma do que o grupo consegue cobrir dentro de um
     * conjunto de dias tem de alcançar o que as turmas exigem ali. */
    for (const dias of subconjuntosDeDias(periodosDaMatriz(matriz))) {
      const slots = dias.flatMap(d => matriz.doDia(d));
      /* ⚠️ Demanda MÍNIMA de professor dentro deste conjunto de períodos: a
       * turma tem `meus` posições aqui — só os períodos DELA contam, senão uma
       * turma da manhã exigiria aula nos períodos da tarde — e as aulas de
       * saldo dela podem cobrir no máximo `semProf` delas. */
      const demanda = turmas.reduce((acc, t) => {
        const meus = slots.reduce((n, x) => n + (t._slots.has(x) ? 1 : 0), 0);
        return acc + Math.max(0, Math.min(t._demanda, meus) - semProfDaTurma.get(t.id));
      }, 0);
      let capacidade = 0;
      for (const p of professores) {
        const carga = aulasDe.get(p.id).length;
        if (!carga) continue;
        capacidade += Math.min(carga, quantosEm(p, matriz, slots));
      }
      if (capacidade < demanda) {
        const nomes = dias.map(d => nomeDoPeriodo(matriz, d)).join(', ');
        achados.push({ tipo: 'capacidade_do_grupo_de_dias', quem: nomes, dias, deficit: demanda - capacidade, severidade: 'impossivel',
          texto: `Em ${nomes} as turmas precisam de ${demanda} aulas e os professores disponíveis cobrem no máximo ${capacidade} — faltam ${demanda - capacidade}.` });
      }
    }

    /* (e) Recurso (quadra, laboratório): aulas que o exigem × horários dele,
     * no total e em cada conjunto de dias. */
    for (const r of recursos) {
      const exigem = aulas.filter(a => a.exigeRecurso === r.id);
      if (!exigem.length) continue;
      const teto = REAIS.size * r.capacidade;
      if (exigem.length > teto) {
        achados.push({ tipo: 'recurso_estourado', quem: r.id, severidade: 'impossivel',
          texto: `${exigem.length} aulas precisam da ${r.id}, que tem ${teto} vaga(s) na semana (${REAIS.size} horários × ${r.capacidade}) — ${exigem.length - teto} não cabem.` });
      } else if (teto - exigem.length <= 3) {
        achados.push({ tipo: 'recurso_no_limite', quem: r.id, severidade: 'aviso',
          texto: `${exigem.length} aulas disputam as ${teto} vagas da ${r.id}: folga de ${teto - exigem.length}. É o recurso crítico desta escola.` });
      }
      for (const dias of subconjuntosDeDias(periodosDaMatriz(matriz))) {
        const slots = dias.flatMap(d => matriz.doDia(d));
        let presos = 0;
        for (const a of exigem) {
          const p = a.prof ? prof.get(a.prof) : null;   // aula de saldo não está presa a dia nenhum
          if (p && p.disponivel && [...p.disponivel].every(s => slots.includes(s))) presos++;
        }
        const vagas = slots.length * r.capacidade;
        if (presos > vagas) {
          const nomes = dias.map(d => nomeDoPeriodo(matriz, d)).join(', ');
          achados.push({ tipo: 'recurso_estourado_no_grupo_de_dias', quem: `${r.id} em ${nomes}`, severidade: 'impossivel',
            texto: `${presos} aulas de ${r.id} só podem acontecer em ${nomes} (pela disponibilidade do professor), e ali há ${vagas} vaga(s).` });
        }
      }
    }

    const unicos = peneirar(achados.filter(a => a.severidade === 'impossivel'));

    return {
      veredicto: unicos.length ? 'impossivel' : 'sem impedimento',
      impossiveis: unicos,
      avisos: achados.filter(a => a.severidade === 'aviso'),
      medidas: {
        turmas: turmas.length, aulas: aulas.length, slots: REAIS.size,
        professores: professores.filter(p => aulasDe.get(p.id).length).length,
        ocupacaoDaTurma: `${turmas[0]._demanda}/${turmas[0]._cabem || REAIS.size}`
      }
    };
  }

  function imprimir(r) {
    const m = r.medidas;
    console.log(`${m.turmas} turmas · ${m.aulas} aulas · ${m.professores} professores · matriz de ${m.slots} horários (turma ocupa ${m.ocupacaoDaTurma})`);
    console.log(`VEREDICTO: ${r.veredicto.toUpperCase()}`);
    if (r.impossiveis.length) {
      console.log('\nImpedimentos (a grade não existe enquanto um deles valer):');
      for (const a of r.impossiveis) console.log(`  ✗ ${a.texto}`);
    }
    if (r.avisos.length) {
      console.log('\nNo limite (possível, mas sem folga):');
      for (const a of r.avisos) console.log(`  ⚠ ${a.texto}`);
    }
  }

  const API = { verificar, imprimir, peneirar, subconjuntosDeDias };
  raiz.MapaHorarioViabilidade = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof self !== 'undefined' ? self : (typeof window !== 'undefined' ? window : globalThis));
