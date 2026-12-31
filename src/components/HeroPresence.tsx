'use client'

import {
  ChimelingProvider,
  iconImageUrl,
  useResolvedUserPresence,
} from '@cairntale/chimeling-react'
import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useId, useState } from 'react'
import styles from './HeroPresence.module.scss'

export default function HeroPresence() {
  return (
    <ChimelingProvider>
      <Presence />
    </ChimelingProvider>
  )
}

function Presence() {
  const { data } = useResolvedUserPresence('user_3GA6hha0H3nrk9rTeCJ3pR6DcvY')
  const presence = data && data.status !== 'offline' ? data : null
  const activity = presence?.activity
  const hash = activity?.iconHash
  const [failedIcon, setFailedIcon] = useState<string>()
  const id = useId()

  return (
    <>
      <span
        className={styles.trigger}
        role="group"
        aria-label="Current activity"
        aria-describedby={presence ? id : undefined}
        inert={!presence}
        tabIndex={0}
      >
        <AnimatePresence>
          {presence && (
            <motion.span
              aria-hidden="true"
              className={styles.dot}
              data-status={presence.status}
              initial={{ '--dot-radius': '0px', '--ring-width': '0px' }}
              animate={{ '--dot-radius': '6px', '--ring-width': '2.5px' }}
              transition={{
                '--dot-radius': { duration: 0.4 },
                '--ring-width': { duration: 0.1 },
              }}
              exit={{
                '--dot-radius': '0px',
                '--ring-width': '0px',
                transition: {
                  '--dot-radius': { duration: 0.4 },
                  '--ring-width': { delay: 0.3, duration: 0.1 },
                },
              }}
            />
          )}
        </AnimatePresence>
      </span>
      {presence && (
        <span className={styles.popover} role="tooltip" id={id}>
          <svg className={styles.tip} viewBox="0 0 24 10" aria-hidden="true">
            <path d="M0 8.5C7 8.5 8 1.5 12 1.5S17 8.5 24 8.5V10H0Z" stroke="none" />
            <path d="M0 8.5C7 8.5 8 1.5 12 1.5S17 8.5 24 8.5" fill="none" />
          </svg>
          {hash && hash !== failedIcon && (
            <img
              alt=""
              width={20}
              height={20}
              src={iconImageUrl('https://chimeling.app', hash)}
              onError={() => setFailedIcon(hash)}
            />
          )}
          {activity && <span className={styles.appName}>{activity.appName}</span>}
          <span className={styles.time}>
            {presence.status === 'idle' ? (
              'Away'
            ) : activity ? (
              <Duration startedAt={activity.startedAt} />
            ) : (
              'Online'
            )}
          </span>
        </span>
      )}
    </>
  )
}

function Duration({ startedAt }: { startedAt: Date | string }) {
  const start = new Date(startedAt).getTime()
  const [now, setNow] = useState(Date.now)
  const minutes = Math.floor((now - start) / 60000)

  useEffect(() => {
    if (!Number.isFinite(start)) return
    const timer = setTimeout(() => setNow(Date.now()), start + (minutes + 1) * 60000 - Date.now())
    return () => clearTimeout(timer)
  }, [start, minutes])

  if (!Number.isFinite(start)) return null
  if (minutes < 1) return 'Just now'
  if (minutes < 60)
    return (
      <>
        {minutes} <small>min</small>
      </>
    )
  return (
    <>
      {Math.floor(minutes / 60)} <small>hr</small>
    </>
  )
}
