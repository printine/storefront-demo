import Image from 'next/image';
import type { ReactNode } from 'react';
import styles from './AccountAuth.module.css';

/** Shared storefront account presentation; authentication stays in each form. */
export function AccountAuthFrame({children}:{children:ReactNode}) {
  return <div className={styles.page}>
    <aside className={styles.story} aria-label="Made personal at Canvas and Co.">
      <div className={styles.storyCopy}>
        <div className={styles.eyebrow}><span aria-hidden="true">✳</span> A little space for you</div>
        <h2>A little more<br /><em>you.</em></h2>
        <p>Your ideas, your everyday favorites.<br />All with a personal touch.</p>
      </div>
      <div className={styles.photos}>
        <figure className={styles.tote}>
          <Image src="/hero/personalized-tote.webp" width={900} height={1125}
            alt="Canvas tote printed with a sun illustration and SUNDAY lettering"
            sizes="(max-width: 760px) 110px, (max-width: 1200px) 22vw, 260px" />
          <figcaption><span>01 / Your art</span><strong>Carry your creativity.</strong></figcaption>
        </figure>
        <figure className={styles.mug}>
          <Image src="/hero/personalized-mug.webp" width={560} height={560}
            alt="Cream ceramic mug personalized with the name mila"
            sizes="(max-width: 760px) 86px, (max-width: 1200px) 16vw, 190px" />
          <figcaption><span>02 / Your words</span><strong>A name, made special.</strong></figcaption>
        </figure>
        <span className={styles.photoSpark} aria-hidden="true">✳</span>
      </div>
      <div className={styles.storyNote}><span aria-hidden="true">↳</span><p>Ordinary things.<br /><em>Uniquely yours.</em></p><span>Canvas &amp; Co.<br />Made personal.</span></div>
    </aside>
    <section className={styles.formPanel} aria-labelledby="account-auth-title">{children}</section>
  </div>;
}
