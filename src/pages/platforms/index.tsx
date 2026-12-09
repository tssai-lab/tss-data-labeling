import { ArrowRightOutlined, SettingFilled } from '@ant-design/icons';
import { Link } from '@umijs/max';
import type { FocusEvent, PointerEvent } from 'react';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import styles from './index.less';
import trainingMotion from './training-orbits.mp4';
import trainingPoster from './training-orbits-poster.png';

type Platform = 'labeling' | 'training' | 'security';

const motionQuery = '(prefers-reduced-motion: no-preference)';
function subscribeToMotionPreference(update: () => void) {
  const query = window.matchMedia(motionQuery);
  query.addEventListener('change', update);
  return () => query.removeEventListener('change', update);
}

export default function Platforms() {
  const playMotion = useSyncExternalStore(
    subscribeToMotionPreference,
    () => window.matchMedia(motionQuery).matches,
    () => false,
  );
  const [held, setHeld] = useState<Platform | null>(null);
  const navRef = useRef<HTMLElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const showVideo = playMotion && held !== 'training';

  useEffect(() => {
    const hovered = navRef.current?.querySelector<HTMLAnchorElement>('a:hover');
    if (hovered) setHeld(hovered.dataset.platform as Platform);
  }, []);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    if (showVideo)
      void video.play().catch(() => {}); // The poster remains visible if autoplay is blocked.
    else video.pause();
  }, [showVideo, playMotion]);

  function cardEvents(platform: Platform) {
    const release = () =>
      setHeld((current) => (current === platform ? null : current));
    return {
      'data-platform': platform,
      'data-logo-held': held === platform || undefined,
      onPointerEnter(event: PointerEvent<HTMLAnchorElement>) {
        if (event.pointerType !== 'touch') setHeld(platform);
      },
      onPointerLeave(event: PointerEvent<HTMLAnchorElement>) {
        if (event.pointerType !== 'touch') release();
      },
      onFocus(event: FocusEvent<HTMLAnchorElement>) {
        if (event.currentTarget.matches(':focus-visible')) setHeld(platform);
      },
      onBlur(event: FocusEvent<HTMLAnchorElement>) {
        if (!event.currentTarget.matches(':hover')) release();
      },
    };
  }
  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <Link
          to="/platforms"
          className={styles.brand}
          aria-label="TSS AI 平台首页"
        >
          <strong>
            TSS<span>/</span>
          </strong>
          <small>AI PLATFORM</small>
        </Link>
      </header>
      <section className={styles.content} aria-labelledby="platform-title">
        <div className={styles.intro}>
          <h1 id="platform-title">选择工作平台</h1>
          <p>选择你要使用的平台，进入对应的工作空间。</p>
        </div>
        <nav ref={navRef} className={styles.grid} aria-label="平台入口">
          <a
            className={`${styles.card} ${styles.labeling}`}
            href={process.env.LABELING_PLATFORM_URL}
            aria-labelledby="labeling-title"
            {...cardEvents('labeling')}
          >
            <div className={styles.cardTop}>
              <small>DATA ANNOTATION</small>
            </div>
            <div className={styles.visual} aria-hidden="true">
              <LabelingLogo animated />
              {held === 'labeling' && <LabelingLogo />}
            </div>
            <h2 id="labeling-title">数据标注平台</h2>
            <p>创建标注任务，校核样本并导出成果。</p>
            <div className={styles.cardBottom}>
              <span>进入标注平台</span>
              <ArrowRightOutlined />
            </div>
          </a>
          <a
            className={`${styles.card} ${styles.training}`}
            href={process.env.TRAINING_PLATFORM_URL}
            aria-labelledby="training-title"
            {...cardEvents('training')}
          >
            <div className={styles.cardTop}>
              <small>MODEL TRAINING</small>
            </div>
            <div className={styles.visual} aria-hidden="true">
              <div className={styles.trainingLogo}>
                <img
                  src={trainingPoster}
                  width="864"
                  height="702"
                  alt=""
                  hidden={showVideo}
                />
                {playMotion && (
                  <video
                    ref={videoRef}
                    src={trainingMotion}
                    poster={trainingPoster}
                    width="576"
                    height="468"
                    hidden={!showVideo}
                    muted
                    loop
                    playsInline
                    disablePictureInPicture
                  />
                )}
              </div>
            </div>
            <h2 id="training-title">模型训练平台</h2>
            <p>管理数据与模型，开展训练和推理。</p>
            <div className={styles.cardBottom}>
              <span>进入训练平台</span>
              <ArrowRightOutlined />
            </div>
          </a>
          <a
            className={`${styles.card} ${styles.security}`}
            href={process.env.AGENT_SECURITY_URL}
            target="_blank"
            rel="noopener noreferrer"
            aria-labelledby="security-title"
            {...cardEvents('security')}
          >
            <div className={styles.cardTop}>
              <small>AGENT SECURITY</small>
            </div>
            <div className={styles.visual} aria-hidden="true">
              <SecurityLogo animated />
              {held === 'security' && <SecurityLogo />}
            </div>
            <h2 id="security-title">智能体安全平台</h2>
            <p>查看智能体资产、运行防护与审计记录。</p>
            <div className={styles.cardBottom}>
              <span>进入安全平台</span>
              <ArrowRightOutlined />
            </div>
          </a>
        </nav>
      </section>
    </main>
  );
}

function LabelingLogo({ animated = false }: { animated?: boolean }) {
  return (
    <div
      className={styles.sampleGrid}
      data-logo-motion={animated || undefined}
      data-logo-still={!animated || undefined}
    >
      <SettingFilled className={styles.sample} />
      <div className={styles.selection}>
        <i />
        <i />
        <i />
        <i />
        <span className={styles.selectionCursor} />
      </div>
    </div>
  );
}

function SecurityLogo({ animated = false }: { animated?: boolean }) {
  return (
    <svg
      width="80"
      height="88"
      viewBox="0 0 88 96"
      fill="none"
      focusable="false"
      aria-hidden="true"
      data-logo-motion={animated || undefined}
      data-logo-still={!animated || undefined}
    >
      {animated && (
        <>
          <defs>
            <clipPath id="shield-interior">
              <path d="M44 8 75 19v43L44 87 13 62V19Z" />
            </clipPath>
            <linearGradient id="shield-scan-light" x2="0" y2="1">
              <stop stopColor="#83ffe0" stopOpacity="0" />
              <stop offset="1" stopColor="#83ffe0" stopOpacity=".48" />
            </linearGradient>
          </defs>
          <g clipPath="url(#shield-interior)">
            <g className={styles.shieldScan}>
              <rect
                x="10"
                width="68"
                height="20"
                fill="url(#shield-scan-light)"
              />
              <path d="M10 20h68" stroke="#c5ffed" strokeWidth="2" />
            </g>
          </g>
        </>
      )}
      <path
        d="M44 5 78 17v47L44 91 10 64V17Z"
        stroke="#a7e6d7"
        strokeWidth="6.5"
        strokeLinejoin="round"
      />
      <path
        className={styles.shieldCheck}
        d="m28 47 11 13 22-29"
        pathLength="1"
        stroke="#a7e6d7"
        strokeWidth="6.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
