import styles from './page.module.scss'
import NavigatorSection from '@/components/NavigatorSection'
import TechShowcase from '@/components/TechShowcase'
import SocialMediaSection from '@/components/SocialMediaSection'
import UnsplashSection from '@/components/UnsplashSection'
import MessageSection from '@/components/MessageSection'
import ProjectShowcase from '@/components/ProjectShowcase'
import FeatureSupportSection from '@/components/FeatureSupportSection'
import TimeSection from '@/components/TimeSection'
import AnimeShowcase from '@/components/AnimeShowcase'
import HeroSection from '@/components/HeroSection'
import FriendsSection from '@/components/FriendsSection'
import BlogPostsSection from '@/components/BlogPostsSection'
import avatar from '@/assets/avatar.jpg'
import type { Person, WithContext } from 'schema-dts'

const personJsonLd: WithContext<Person> = {
  '@context': 'https://schema.org',
  '@type': 'Person',
  name: 'Will',
  honorificPrefix: 'Mr.',
  gender: 'https://schema.org/Male',
  url: 'https://mrwillcom.com/',
  description: 'Full-stack developer, design engineer and photographer.',
  image: new URL(avatar.src, 'https://mrwillcom.com/').href,
  sameAs: [
    'https://github.com/MrWillCom',
    'https://gts.mrwillcom.com/@mrwillcom',
    'https://x.com/MrWillCom',
    'https://www.threads.com/@mr_will_com',
    'https://www.instagram.com/mr_will_com/',
    'https://unsplash.com/@mrwillcom',
  ],
}

export default async function Home() {
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(personJsonLd).replace(/</g, '\\u003c'),
        }}
      />
      <main className={styles.main}>
        <HeroSection />
        <SocialMediaSection />
        <TimeSection />
        <NavigatorSection />
        <BlogPostsSection />
        <TechShowcase />
        <UnsplashSection />
        <ProjectShowcase />
        <FriendsSection />
        <AnimeShowcase />
        <MessageSection />
        <FeatureSupportSection />
        <footer className={styles.footer}>
          <p className={styles.attribution}>
            <a href="https://sunrise-sunset.org/api">Sunrise-Sunset (sunrise-sunset.org/api)</a> is
            used for sunrise and sunset data.
          </p>
          <p className={styles.attribution}>
            <a href="https://cy4n.dev/post/make-a-snowfall-with-webgpu">用 WebGPU 来造一场雪</a>{' '}
            inspired the snowfall.
          </p>
          <p className={styles.copyright}>© 2021–{new Date().getFullYear()} Mr. Will (MrWillCom)</p>
        </footer>
      </main>
    </>
  )
}
