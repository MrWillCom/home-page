import styles from './FeatureSupportSection.module.scss'
import VisuallyHidden from './VisuallyHidden'
import CSSSupports from './CSSSupports'
import type { ReactNode } from 'react'

function Row({ status, feature }: { status: ReactNode; feature: ReactNode }) {
  return (
    <div className={styles.item}>
      <dd>{status}</dd>
      <dt>{feature}</dt>
    </div>
  )
}

export default function FeatureSupportSection() {
  return (
    <section className={styles.sect}>
      <VisuallyHidden>
        <h2>About This Page</h2>
      </VisuallyHidden>
      <p className={styles.description}>
        This page uses <i>state-of-the-art web technologies</i>. To fully appreciate its stunning
        details, <i>Chromium-based browsers</i> are recommended.
      </p>
      <p className={styles.description}>Your browser:</p>
      <dl className={styles.dl}>
        <Row
          status={<CSSSupports condition="corner-shape: squircle" />}
          feature={
            <>
              CSS: <code>corner-shape</code>
            </>
          }
        />
        <Row
          status={<CSSSupports condition="interpolate-size: allow-keywords" />}
          feature={
            <>
              CSS: <code>interpolate-size</code>
            </>
          }
        />
      </dl>
    </section>
  )
}
