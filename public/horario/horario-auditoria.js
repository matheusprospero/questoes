'use strict';
/* =====================================================================
 * horario-auditoria.js  —  reconta a grade PRONTA, por fora do solver
 *
 * ⚠️ ESTE ARQUIVO MORA NA RAIZ porque quem o roda é o WEB WORKER: é lá que
 * está o contexto do solver (`C`), e mandá-lo inteiro para a tela custaria
 * os `Int32Array` de ocupação, que crescem com o quadrado do tamanho da
 * escola. `tools/` não vai ao ar, então as ferramentas de medição carregam
 * ESTE arquivo.
 *
 * ⚠️ O VALOR DELE ESTÁ EM SER INDEPENDENTE: ele não lê o custo do solver,
 * reconta tudo na grade pronta. É o que separa "o solver diz que está bom"
 * de "a grade está boa". 🚫 Não o faça consultar `r.custo`, e 🚫 não o deixe
 * contar diferente do que o solver COBRA — ele já errou assim uma vez,
 * somando dia curto por período quando o solver cobra por dia de calendário,
 * e acusava 70 onde havia 5.
 * ===================================================================== */

(function (raiz) {

  /* ---------- auditoria independente: conta na grade PRONTA ---------- */
  function auditar(C, E) {
    const r = { conflitos: 0, foraDaDisponibilidade: 0, triplaIndevida: 0, triplaRegente: 0,
                tresNoDia: 0, quebraRegente: 0, janelas: 0, maiorJanela: 0,
                duplas: 0, semProf: 0, recursoEstourado: 0,
                picadas: 0, profAcima: 0, diasDe1: 0, diasDe2: 0, diasTrab: 0,
                periodosDe1: 0, periodosDe2: 0, diasCurtos: 0,
                /* ⚠️ IDA = um meio-período em que o professor vem à escola.
                 * Manhã e tarde do mesmo dia são DUAS idas, e é essa a
                 * contagem que a SME está olhando (2026-11-30): a queixa foi
                 * "o professor indo 4 vezes na semana, no período da tarde,
                 * cada dia para dar uma aula". `idasMinimas` é o que a carga
                 * dele EXIGE, por turno — sem esse número ao lado, "154
                 * idas" não diz se é muito ou pouco. */
                idas: 0, idasMinimas: 0, idasExtra: 0, idasDe1Aula: 0, idasCurtas: 0,
                /* ⚠️ ONDE está cada violação dura, para a tela MARCAR a
                 * célula (edição manual, desde 2026-12-01). É a MESMA conta
                 * dos totais acima — 🚫 não recalcule conflito na tela: duas
                 * réguas divergem na primeira correção, e a célula passaria a
                 * acender sem o número subir, ou o contrário. */
                onde: [],
                /* ⚠️ Quantas das aulas "fora da disponibilidade" são, na
                 * verdade, o professor em OUTRA escola que já confirmou o
                 * horário dela (desde 2026-12-04). Elas CONTINUAM dentro de
                 * `foraDaDisponibilidade` — a regra é a mesma e dura —, e o
                 * número à parte é o que deixa a tela dizer qual das duas
                 * coisas a pessoa tem de resolver. */
                emOutraEscola: 0,
                /* ⚠️ Aulas num horário em que o professor foi SUGERIDO para
                 * outra unidade (rodada da Secretaria). É AVISO, não erro:
                 * a sugestão não é fato, e a regra é só "prefere não". */
                emSugestaoOutra: 0,
                /* ⚠️ O DESLOCAMENTO entre unidades (desde 2026-12-05). As
                 * duas primeiras CONTINUAM dentro de `foraDaDisponibilidade`
                 * (são horários proibidos, como a aula de fora), e o número
                 * à parte é o que deixa a tela dizer o motivo:
                 *   emTransito — aula no horário vizinho ao que ele tem em
                 *                outra unidade, sem recreio nem almoço no meio
                 *   voltaOutra — aula entre duas aulas da MESMA outra unidade
                 * `vaiEVolta` é à parte e DURA: aulas daqui que, no dia,
                 * ficaram dos dois lados de uma aula de fora (A → B → A).
                 * `deslocSugestao` é AVISO: o mesmo, contra horário só
                 * SUGERIDO para outra unidade. */
                emTransito: 0, voltaOutra: 0, vaiEVolta: 0, deslocSugestao: 0,
                /* ⚠️ ONDE estão os AVISOS contra horário só SUGERIDO para
                 * outra unidade (2026-12-13, relato da SME): na rodada da
                 * Secretaria a sugestão das unidades anteriores é DURA, e a
                 * unidade sai "com problema"; aberta depois, a mesma aula é
                 * só "prefere não" — e sem célula marcada a pessoa não acha
                 * o problema. À parte de `onde` de propósito: aviso não é
                 * conflito, e nada que conta conflito pode passar a contá-lo. */
                avisos: [] };
    /* ⚠️ No choque com OUTRA unidade, a marca leva o professor (índice) e
     * a unidade: é o que deixa a tela escrever "fulano tem aula na unidade
     * X na segunda, 3ª da manhã" em vez de só acender a célula (relato da
     * SME em 2026-12-04: na escola que confirmou primeiro o choque não era
     * explícito). A tela não reconta nada: lê daqui. */
    const marcar = (t, s, motivo, extra) => r.onde.push(Object.assign({ turma: t, slot: s, motivo }, extra));
    for (let p = 0; p < C.nP; p++) for (let s = 0; s < C.S; s++) {
      const o = E.ocupProf[p * C.S + s];
      if (o <= 0) continue;
      const choque = o > 1, fora = !!C.indisp[p * C.S + s];
      if (choque) r.conflitos += o - 1;
      if (fora) r.foraDaDisponibilidade += o;
      const outra = fora && C.foraEscola ? C.foraEscola.get(p * C.S + s) : null;
      if (outra) r.emOutraEscola += o;
      const desl = !outra && C.deslocamento ? C.deslocamento.get(p * C.S + s) : null;
      const deslDuro = fora && desl && desl.duro ? desl : null;
      if (deslDuro) deslDuro.tipo === 'transito' ? r.emTransito += o : r.voltaOutra += o;
      const sugU = !fora && C.sugeridaOutra ? C.sugeridaOutra.get(p * C.S + s) : null;
      const deslSug = !fora && !sugU && desl && !desl.duro ? desl : null;
      if (!fora && desl && !desl.duro) r.deslocSugestao += o;
      if (sugU) r.emSugestaoOutra += o;
      if (sugU || deslSug) {
        const tipo = sugU ? 'sugestao' : deslSug.tipo === 'transito' ? 'transitoSug' : 'voltaSug';
        const unidade = sugU || deslSug.unidade;
        const motivo = sugU ? `horário sugerido ao professor na unidade ${unidade} (sugestão, ainda não confirmada)`
          : deslSug.tipo === 'transito'
            ? `sem aula de trânsito: o professor foi sugerido na unidade ${unidade} no horário vizinho`
            : `o professor iria à unidade ${unidade} (sugerida), viria para cá e voltaria no mesmo dia`;
        for (let t = 0; t < C.nT; t++) {
          const a = E.grade[t * C.S + s];
          if (a >= 0 && C.aulaProf[a] === p) r.avisos.push({ turma: t, slot: s, motivo, prof: p, unidade, tipo });
        }
      }
      if (!choque && !fora) continue;
      const motivo = choque ? 'o professor está em outra turma neste horário'
        : outra ? `o professor dá aula na unidade ${outra} neste horário`
        : deslDuro ? (deslDuro.tipo === 'transito'
            ? `sem aula de trânsito: o professor dá aula na unidade ${deslDuro.unidade} no horário vizinho`
            : `o professor iria à unidade ${deslDuro.unidade}, viria para cá e voltaria a ela no mesmo dia`)
        : 'horário fora da disponibilidade do professor';
      /* o choque daqui também leva o professor: é por ele que a rodada acha
       * a unidade que segura a agenda dele (relato da SME em 2026-12-13) */
      const extra = choque ? { prof: p }
        : outra ? { prof: p, unidade: outra, tipo: 'choque' }
        : deslDuro ? { prof: p, unidade: deslDuro.unidade, tipo: deslDuro.tipo }
        : { prof: p };
      /* acha as turmas em que esse professor está neste horário */
      for (let t = 0; t < C.nT; t++) {
        const a = E.grade[t * C.S + s];
        if (a >= 0 && C.aulaProf[a] === p) marcar(t, s, motivo, extra);
      }
    }
    /* ⚠️ O "VAI E VOLTA" A → B → A, recontado na grade: no dia em que o
     * professor tem aula em outra unidade, as aulas daqui têm de ficar todas
     * no mesmo intervalo entre as aulas de lá. Ficam marcadas as que estão
     * fora do intervalo que concentra mais aulas — são elas que teriam de
     * mudar —, com o nome da unidade que ficou no meio. */
    if (C.vv) for (let p = 0; p < C.nP; p++) {
      if (!C.vv[p]) continue;
      for (const g of C.vv[p]) {
        const cnt = new Array(g.nG).fill(0);
        const ocup = [];
        for (let i = 0; i < g.slots.length; i++)
          if (E.ocupProf[p * C.S + g.slots[i]] > 0) { cnt[g.gap[i]]++; ocup.push(i); }
        if (!ocup.length) continue;
        let gm = 0;
        for (let k = 1; k < g.nG; k++) if (cnt[k] > cnt[gm]) gm = k;
        const fora = ocup.filter(i => g.gap[i] !== gm);
        if (!fora.length) continue;
        if (!g.duro) {
          r.deslocSugestao += fora.length;
          for (const i of fora) {
            const s = g.slots[i], gi = g.gap[i];
            const u = (gi < gm ? g.fora[gi] : g.fora[gi - 1]).unidade;
            for (let t = 0; t < C.nT; t++) {
              const a = E.grade[t * C.S + s];
              if (a >= 0 && C.aulaProf[a] === p)
                r.avisos.push({ turma: t, slot: s, prof: p, unidade: u, tipo: 'voltaSug',
                  motivo: `vai e volta: o professor iria à unidade ${u} (sugerida) e voltaria para cá no mesmo dia` });
            }
          }
          continue;
        }
        r.vaiEVolta += fora.length;
        for (const i of fora) {
          const s = g.slots[i], gi = g.gap[i];
          const u = (gi < gm ? g.fora[gi] : g.fora[gi - 1]).unidade;
          for (let t = 0; t < C.nT; t++) {
            const a = E.grade[t * C.S + s];
            if (a >= 0 && C.aulaProf[a] === p)
              marcar(t, s, `vai e volta: o professor iria à unidade ${u} e voltaria para cá no mesmo dia`,
                     { prof: p, unidade: u, tipo: 'vaiVolta' });
          }
        }
      }
    }
    for (let rr = 0; rr < C.nR; rr++) for (let s = 0; s < C.S; s++) {
      const o = E.ocupRec[rr * C.S + s];
      if (o > C.capRec[rr]) r.recursoEstourado += o - C.capRec[rr];
    }
    for (let t = 0; t < C.nT; t++) for (let d = 0; d < C.D; d++) {
      const conta = {};
      for (let i = 0; i < C.PD; i++) {
        const a = E.grade[t * C.S + d * C.PD + i];
        if (a < 0) continue;
        const k = C.aulas[a].disciplina;
        conta[k] = (conta[k] || 0) + 1;
        if (C.aulaProf[a] < 0) r.semProf++;
      }
      for (const [k, v] of Object.entries(conta)) {
        const teto = C.maxDia[t * C.nD + C.iDisc.get(k)];
        if (v > teto) r.tresNoDia += v - teto;
      }
      for (const bl of C.blocos) {
        let i = 0;
        while (i < bl.length) {
          const a = E.grade[t * C.S + d * C.PD + bl[i]];
          if (a < 0 || C.aulaProf[a] < 0) { i++; continue; }
          const pr = C.aulaProf[a]; let j = i;
          while (j + 1 < bl.length) {
            const b = E.grade[t * C.S + d * C.PD + bl[j + 1]];
            if (b < 0 || C.aulaProf[b] !== pr) break;
            j++;
          }
          const run = j - i + 1;
          if (run >= 3) { C.ehRegente[pr] ? r.triplaRegente++ : r.triplaIndevida++; }
          if (run === 2 && C.querDupla[C.aulaDisc[a]]) r.duplas++;
          i = j + 1;
        }
        if (C.ehF1[t]) {
          let ped = 0, ant = -1;
          for (const i2 of bl) {
            const a = E.grade[t * C.S + d * C.PD + i2];
            const q = a >= 0 && C.aulaProf[a] >= 0 && C.ehRegente[C.aulaProf[a]] && C.aulaTurma[a] === t ? C.aulaProf[a] : -1;
            if (q >= 0 && q !== ant) ped++;
            ant = q;
          }
          if (ped > 1) r.quebraRegente += ped - 1;
        }
      }
    }
    /* ⚠️ A JANELA é por PERÍODO e o DIA CURTO é por DIA DE CALENDÁRIO — e a
     * auditoria tem de contar do mesmo jeito que o solver cobra, senão ela
     * acusa o que ninguém está cobrando. Medido em 2026-11-30 na José Delibo:
     * contando por período, "dias com menos de 3 aulas" dava 70; por dia de
     * calendário, 5 — e o custo do solver (1.500 de 1.514) correspondia
     * exatamente aos 5. A auditoria estava condenando quem dá 1 aula de manhã
     * e 2 à tarde na MESMA escola, que fez uma viagem de três aulas.
     * 🚫 Não volte a somar dia curto por período. */
    const nDiasCal = C.nDias || (C.matriz.nDias || C.matriz.dias.length);
    for (let p = 0; p < C.nP; p++) {
      if (!C.cargaProf[p]) continue;
      let jp = 0;
      const noDia = new Int32Array(nDiasCal);
      for (let d = 0; d < C.D; d++) {
        let pri = -1, ult = -1, n = 0;
        for (let i = 0; i < C.PD; i++) if (E.ocupProf[p * C.S + d * C.PD + i] > 0) { if (pri < 0) pri = i; ult = i; n++; }
        if (!n) continue;
        noDia[d % nDiasCal] += n;
        if (n === 1) r.periodosDe1++; else if (n === 2) r.periodosDe2++;
        if (n > 1) { const v = ult - pri + 1 - n; jp += v; if (v > r.maiorJanela) r.maiorJanela = v; }
      }
      for (let k = 0; k < nDiasCal; k++) {
        const n = noDia[k];
        if (!n) continue;
        r.diasTrab++;
        if (n === 1) r.diasDe1++; else if (n === 2) r.diasDe2++;
        if (n < (C.pisoDia ? C.pisoDia[p] : 3)) r.diasCurtos++;
      }
      /* as idas DESTE professor, e quantas a carga dele exige */
      let idas = 0;
      for (let d = 0; d < C.D; d++) {
        let n = 0;
        for (let i2 = 0; i2 < C.PD; i2++) if (E.ocupProf[p * C.S + d * C.PD + i2] > 0) n++;
        if (!n) continue;
        idas++;
        if (n === 1) r.idasDe1Aula++;
        if (n < (C.pisoPeriodo ? C.pisoPeriodo[p] : 3)) r.idasCurtas++;
      }
      r.idas += idas;
      const minIdas = C.minComp ? C.minComp[p] : idas;
      r.idasMinimas += minIdas;
      if (idas > minIdas) r.idasExtra += idas - minIdas;
      r.janelas += jp;
      if (jp > 1) r.profAcima++;
    }
    /* a aula picada: a mesma disciplina duas vezes no dia, separada */
    for (let t = 0; t < C.nT; t++) for (let d = 0; d < C.D; d++) {
      const conta = {};
      for (let i = 0; i < C.PD; i++) { const a = E.grade[t * C.S + d * C.PD + i]; if (a >= 0) conta[C.aulaDisc[a]] = (conta[C.aulaDisc[a]] || 0) + 1; }
      for (const k of Object.keys(conta)) {
        if (conta[k] < 2 || C.discDoRegente[t * C.nD + (+k)]) continue;
        let ped = 0, dentro = false;
        for (let q = 0; q < C.PD; q++) {
          const a = E.grade[t * C.S + d * C.PD + q];
          const ehK = a >= 0 && C.aulaDisc[a] === (+k);
          if (ehK && (!dentro || q === C.matriz.recreioApos)) ped++;
          dentro = ehK;
        }
        if (ped > 1) r.picadas += ped - 1;
      }
    }
    return r;
  }

  const API = { auditar };
  raiz.MapaHorarioAuditoria = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof self !== 'undefined' ? self : (typeof window !== 'undefined' ? window : globalThis));
