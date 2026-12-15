// CLASSIFICAÇÃO: INTERNO — conta de papel "escola" ou o professor (admin).
// A ferramenta mora em public/horario/ (adaptada da Grade de Horário do MAPA)
// e abre aqui numa moldura da mesma origem: a planilha, a grade, as versões e
// a disponibilidade ficam NO NAVEGADOR de quem usa — nada vai ao Supabase.
import { CalendarClock } from 'lucide-react'
import styles from './GradeHorario.module.css'

export default function GradeHorario() {
  const src = `${import.meta.env.BASE_URL}horario/index.html`
  return (
    <div className={styles.page}>
      <div className={styles.header}>
        <h1 className={styles.titulo}><CalendarClock size={22} /> Grade de Horário</h1>
        <p className={styles.subtitulo}>
          Suba a planilha das aulas da escola, gere a grade e ajuste à mão. Tudo fica neste
          navegador: em outro computador, suba a planilha de novo.
        </p>
      </div>
      <iframe className={styles.moldura} src={src} title="Grade de Horário" />
    </div>
  )
}
