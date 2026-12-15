'use strict';
/* =====================================================================
 * horario-envio.js  —  o quadro "Planilha da escola" da Grade de Horário
 *
 * Liga o campo de arquivo à leitura (horario-planilha.js) e entrega a lista
 * de aulas à tela (horario-escola.js). Diz por extenso o que entrou, o que
 * ficou de fora e por quê.
 *
 * ⚠️ Planilha com linha recusada NÃO é aceita pela metade em silêncio: a
 * tela lista as linhas com o motivo e pergunta antes de montar a grade sem
 * elas. Uma aula que some deixa um horário vago que ninguém explica.
 * ===================================================================== */
(function () {
  if (window.__HORARIO_FORA) return;
  const $ = s => document.querySelector(s);
  const esc = x => String(x == null ? '' : x)
    .replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  function resumo(plan) {
    const turmas = new Set(plan.regs.map(r => r.turma)).size;
    const profs = new Set(plan.regs.map(r => r.prof).filter(Boolean)).size;
    const aulas = plan.regs.reduce((s, r) => s + r.carga, 0);
    const semProf = plan.regs.filter(r => !r.prof).reduce((s, r) => s + r.carga, 0);
    return `<span class="ok"><i class="bi bi-check-circle-fill"></i> ${esc(plan.escola)}`
      + (plan.ano ? ` · ${esc(plan.ano)}` : '') + '</span> — '
      + `${turmas} turma(s), ${profs} professor(es), ${aulas} aulas por semana`
      + (semProf ? `, ${semProf} a atribuir (sem professor)` : '') + '.';
  }

  function desenharResumo(plan, extra) {
    $('#planResumo').innerHTML = (plan ? resumo(plan) : '') + (extra || '');
  }

  async function aoEscolher(ev) {
    const arq = ev.target.files && ev.target.files[0];
    if (!arq) return;
    $('#planResumo').innerHTML = '<i class="bi bi-hourglass-split"></i> lendo a planilha…';
    let plan;
    try {
      plan = await window.MapaHorarioPlanilha.lerArquivo(arq);
    } catch (e) {
      $('#planResumo').innerHTML = `<span class="erro"><b>Não foi possível ler a planilha:</b> ${esc(e.message || e)}</span>`;
      ev.target.value = '';
      return;
    }
    let extra = '';
    if (plan.avisos.length)
      extra += '<ul>' + plan.avisos.map(a => `<li>${esc(a)}</li>`).join('') + '</ul>';
    if (plan.erros.length) {
      extra += `<div class="erro mt-1"><b>${plan.erros.length} linha(s) ficaram de fora:</b><ul>`
        + plan.erros.slice(0, 30).map(e => `<li>${e.linha ? 'linha ' + e.linha + ': ' : ''}${esc(e.motivo)}</li>`).join('')
        + (plan.erros.length > 30 ? `<li>… e mais ${plan.erros.length - 30}</li>` : '') + '</ul></div>';
    }
    if (!plan.regs.length) {
      $('#planResumo').innerHTML = '<span class="erro"><b>A planilha não tem nenhuma aula que possa entrar na grade.</b></span>' + extra;
      ev.target.value = '';
      return;
    }
    if (!plan.escola) plan.escola = 'Minha escola';
    if (plan.erros.length && !window.confirm(`${plan.erros.length} linha(s) da planilha não puderam ser lidas `
        + 'e ficariam FORA da grade (o motivo está na tela). Montar a grade sem elas?')) {
      desenharResumo(null, extra);
      ev.target.value = '';
      return;
    }
    if (window.MapaHorarioEscola.usarPlanilha(plan)) desenharResumo(plan, extra);
    ev.target.value = '';
  }

  function iniciar() {
    $('#arqPlanilha').addEventListener('change', aoEscolher);
    $('#btnModelo').addEventListener('click', async () => {
      try { await window.MapaHorarioPlanilha.baixarModelo(); }
      catch (e) { alert('Não foi possível gerar o modelo: ' + (e.message || e)); }
    });
    /* a última planilha subida neste navegador */
    const plan = window.MapaHorarioEscola && window.MapaHorarioEscola.planilha();
    if (plan) desenharResumo(plan, ' <span class="text-muted">(a última planilha subida neste navegador)</span>');
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar);
  else iniciar();
})();
