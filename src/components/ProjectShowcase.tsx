import styles from './ProjectShowcase.module.scss'
import type { ReactNode } from 'react'
import VisuallyHidden from './VisuallyHidden'
import { formatDistanceToNow } from 'date-fns'
import Image from 'next/image'
import hexoThemeCupertinoImage from '@/assets/hexo-theme-cupertino.webp'
import linkdingXImage from '@/assets/linkdingX.webp'
import quote0Image from '@/assets/quote0.webp'
import nextMastodonGalleryImage from '@/assets/next-mastodon-gallery.png'
import chimelingImage from '@/assets/chimeling.webp'
import shrugImage from '@/assets/shrug.svg'

function ProjectCard({
  title,
  description,
  techs,
  stats,
  links,
  image,
}: {
  title: ReactNode
  description: ReactNode
  techs: Array<string>
  stats: Array<{ key: ReactNode; value: ReactNode }>
  links: Array<ReactNode>
  image: ReactNode
}) {
  return (
    <article className={styles.projectCard}>
      <div className={styles.left}>
        <h3 className={styles.title}>{title}</h3>
        <p className={styles.description}>{description}</p>
        <ul className={styles.techs}>
          {...techs.map(t => (
            <li>
              <i className={'si si-' + t} title={t} />
            </li>
          ))}
        </ul>
        <dl className={styles.stats}>
          {...stats.map(s => (
            <div className={styles.dlItem}>
              <dt>{s.key}</dt>
              <dd>{s.value}</dd>
            </div>
          ))}
        </dl>
        <ul className={styles.links}>{...links.map(l => <li>{l}</li>)}</ul>
      </div>
      <div className={styles.right}>
        <div className={styles.imageContainer}>{image}</div>
      </div>
    </article>
  )
}

async function fetchGitHubStars(repo: string) {
  try {
    const response = await fetch(`https://api.github.com/repos/${repo}`, {
      next: { revalidate: 3600 },
    })

    if (!response.ok) {
      throw new Error(`GitHub API responded with status ${response.status}`)
    }

    const data = await response.json()
    return data.stargazers_count.toString()
  } catch (error) {
    console.error(error)
    return '-'
  }
}

async function fetchLastCommitDate(repo: string) {
  try {
    const response = await fetch(`https://api.github.com/repos/${repo}/commits?per_page=1`, {
      next: { revalidate: 3600 },
    })

    if (!response.ok) {
      throw new Error(`GitHub API responded with status ${response.status}`)
    }

    const data = await response.json()
    if (data && data.length > 0 && data[0].commit.committer.date) {
      return new Date(data[0].commit.committer.date)
    }
    return new Date(0)
  } catch (error) {
    console.error(error)
    return new Date(0)
  }
}

async function fetchFirstCommitDate(repo: string) {
  try {
    const response = await fetch(`https://api.github.com/repos/${repo}`, {
      next: { revalidate: 3600 },
    })

    if (!response.ok) {
      throw new Error(`GitHub API responded with status ${response.status}`)
    }

    const data = await response.json()
    if (data.created_at) {
      return new Date(data.created_at)
    }
    return new Date(0)
  } catch (error) {
    console.error(error)
    return new Date(0)
  }
}

export default async function ProjectShowcase() {
  return (
    <section className={styles.sect}>
      <VisuallyHidden>
        <h2>Projects</h2>
      </VisuallyHidden>
      <ProjectCard
        title="Chimeling"
        description="Live presence for your website, handled end to end."
        techs={['redis', 'nextdotjs', 'prisma', 'sass']}
        stats={[
          {
            key: 'Age',
            value: formatDistanceToNow(new Date('2026-06-27T11:36:48+08:00')),
          },
        ]}
        links={[
          <a href="https://chimeling.app/" target="_blank">
            Website
          </a>,
        ]}
        image={
          <Image
            src={chimelingImage}
            alt="Screenshot of the hero of chimeling.app"
            width={1152}
            height={648}
            placeholder="blur"
          />
        }
      />
      <ProjectCard
        title="Hexo Theme Cupertino"
        description="A modern and elegant theme for Hexo blogs, which is beautifully designed and has gorgeous details."
        techs={['hexo', 'ejs', 'sass', 'css']}
        stats={[
          {
            key: 'Stars',
            value: await fetchGitHubStars('MrWillCom/hexo-theme-cupertino'),
          },
          {
            key: 'Last updated',
            value: formatDistanceToNow(
              await fetchLastCommitDate('MrWillCom/hexo-theme-cupertino'),
              { addSuffix: true },
            ),
          },
          {
            key: 'Age',
            value: formatDistanceToNow(
              await fetchFirstCommitDate('MrWillCom/hexo-theme-cupertino'),
            ),
          },
        ]}
        links={[
          <a href="https://cupertino.mrwillcom.com/" target="_blank">
            Docs
          </a>,
          <a href="https://github.com/MrWillCom/hexo-theme-cupertino" target="_blank">
            GitHub
          </a>,
          <a href="https://npmx.dev/package/hexo-theme-cupertino" target="_blank">
            npm
          </a>,
        ]}
        image={
          <Image
            src={hexoThemeCupertinoImage}
            alt="Screenshot of Hexo Theme Cupertino"
            width={1152}
            height={648}
            placeholder="blur"
          />
        }
      />
      <ProjectCard
        title="Shrug"
        description="Binary classifier for reply-decision modeling in conversation contexts."
        techs={['python', 'pytorch', 'huggingface']}
        stats={[
          {
            key: 'Stars',
            value: await fetchGitHubStars('MrWillCom/Shrug'),
          },
          {
            key: 'Last updated',
            value: formatDistanceToNow(await fetchLastCommitDate('MrWillCom/Shrug'), {
              addSuffix: true,
            }),
          },
          {
            key: 'Age',
            value: formatDistanceToNow(await fetchFirstCommitDate('MrWillCom/Shrug')),
          },
        ]}
        links={[
          <a href="https://blog.mrwillcom.com/2026/05/27/shrug/" target="_blank">
            Write-up
          </a>,
          <a href="https://github.com/MrWillCom/Shrug" target="_blank">
            GitHub
          </a>,
        ]}
        image={<Image src={shrugImage} alt="Shrug wordmark" width={964} height={532} />}
      />
      <ProjectCard
        title="linkdingX"
        description="The persistent, offline-first sidepanel companion for your linkding instance."
        techs={['googlechrome', 'wxt', 'swr', 'tailwindcss']}
        stats={[
          {
            key: 'Stars',
            value: await fetchGitHubStars('MrWillCom/linkdingX'),
          },
          {
            key: 'Last updated',
            value: formatDistanceToNow(await fetchLastCommitDate('MrWillCom/linkdingX'), {
              addSuffix: true,
            }),
          },
          {
            key: 'Age',
            value: formatDistanceToNow(await fetchFirstCommitDate('MrWillCom/linkdingX')),
          },
        ]}
        links={[
          <a href="https://github.com/MrWillCom/linkdingX" target="_blank">
            GitHub
          </a>,
        ]}
        image={<Image src={linkdingXImage} alt="Screenshot of linkdingX" placeholder="blur" />}
      />
      <ProjectCard
        title="quote0"
        description="TypeScript SDK and CLI for Quote/0."
        techs={['typescript']}
        stats={[
          {
            key: 'Stars',
            value: await fetchGitHubStars('MrWillCom/quote0'),
          },
          {
            key: 'Last updated',
            value: formatDistanceToNow(await fetchLastCommitDate('MrWillCom/quote0'), {
              addSuffix: true,
            }),
          },
          {
            key: 'Age',
            value: formatDistanceToNow(await fetchFirstCommitDate('MrWillCom/quote0')),
          },
        ]}
        links={[
          <a href="https://github.com/MrWillCom/quote0" target="_blank">
            GitHub
          </a>,
          <a href="https://npmx.dev/package/quote0" target="_blank">
            npm
          </a>,
        ]}
        image={
          <Image src={quote0Image} alt="Photo of quote0 on a quote0 device" placeholder="blur" />
        }
      />
      <ProjectCard
        title="Next Mastodon Gallery"
        description="A Next.js-powered gallery for Mastodon."
        techs={['nextdotjs', 'sass', 'swr']}
        stats={[
          {
            key: 'Stars',
            value: await fetchGitHubStars('MrWillCom/next-mastodon-gallery'),
          },
          {
            key: 'Last updated',
            value: formatDistanceToNow(
              await fetchLastCommitDate('MrWillCom/next-mastodon-gallery'),
              { addSuffix: true },
            ),
          },
          {
            key: 'Age',
            value: formatDistanceToNow(
              await fetchFirstCommitDate('MrWillCom/next-mastodon-gallery'),
            ),
          },
        ]}
        links={[
          <a href="https://gallery.mrwillcom.com/" target="_blank">
            Preview
          </a>,
          <a href="https://github.com/MrWillCom/next-mastodon-gallery" target="_blank">
            GitHub
          </a>,
        ]}
        image={
          <Image
            src={nextMastodonGalleryImage}
            alt="Screenshot of Next Mastodon Gallery"
            placeholder="blur"
          />
        }
      />
    </section>
  )
}
