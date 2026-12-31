import RandomGreeting from '@/components/RandomGreeting'
import styles from './HeroSection.module.scss'
import { unstable_cache } from 'next/cache'
import _ from 'lodash'
import { getRandomGreeting } from '@/data/greetings'
import Avatar from './Avatar'
import HeroPresence from './HeroPresence'

const getTimeBasedGreeting = unstable_cache(
  async () => {
    return getRandomGreeting()
  },
  ['random-greeting'],
  { revalidate: 60 },
)

export default async function HeroSection() {
  const initialGreeting = await getTimeBasedGreeting()

  return (
    <section className={styles.hero}>
      <div className={styles.left}>
        <h1 className={styles.greeting}>
          <RandomGreeting initial={initialGreeting} />
          I&apos;m&nbsp;<strong>Mr.&nbsp;Will</strong>!
        </h1>
        <p className={styles.description}>
          <i>Full-stack developer</i>, <i>design engineer</i> and <i>photographer</i>.
        </p>
      </div>
      <div className={styles.right}>
        <Avatar className={styles.avatar} />
        <HeroPresence />
      </div>
    </section>
  )
}
