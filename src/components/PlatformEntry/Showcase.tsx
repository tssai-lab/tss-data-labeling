import type { PointerEvent } from 'react';
import { AnnotationArtwork, SecurityArtwork, TrainingArtwork } from './Artwork';
import styles from './index.module.less';

const platforms = {
  labeling: {
    name: '数据标注平台',
    english: 'DATA ANNOTATION',
    description: '为原始数据赋予语义。',
    theme: styles.annotationPanel,
    Artwork: AnnotationArtwork,
  },
  training: {
    name: '模型训练平台',
    english: 'MODEL TRAINING',
    description: '从数据中学习规律。',
    theme: styles.trainingPanel,
    Artwork: TrainingArtwork,
  },
  security: {
    name: '智能体安全平台',
    english: 'AGENT SECURITY',
    description: '守护智能体的运行边界。',
    theme: styles.securityPanel,
    Artwork: SecurityArtwork,
  },
};

const handleShowcasePointer = (event: PointerEvent<HTMLElement>): void => {
  // 只对精细指针启用视差，避免影响触摸滚动和减少动态效果偏好。
  if (
    !window.matchMedia(
      '(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)',
    ).matches
  )
    return;
  const panel = event.currentTarget;
  const bounds = panel.getBoundingClientRect();
  const x = Math.max(
    0,
    Math.min(1, (event.clientX - bounds.left) / bounds.width),
  );
  const y = Math.max(
    0,
    Math.min(1, (event.clientY - bounds.top) / bounds.height),
  );
  panel.style.setProperty('--tilt-x', `${(0.5 - y) * 8}deg`);
  panel.style.setProperty('--tilt-y', `${(x - 0.5) * 10}deg`);
};

const resetShowcasePointer = (event: PointerEvent<HTMLElement>): void => {
  for (const property of ['--tilt-x', '--tilt-y']) {
    event.currentTarget.style.removeProperty(property);
  }
};

export default function PlatformShowcase({
  platform,
}: {
  platform: keyof typeof platforms;
}) {
  const { name, english, description, theme, Artwork } = platforms[platform];
  return (
    <section
      className={`${styles.showcase} ${theme}`}
      aria-labelledby="entry-title"
      onPointerMove={handleShowcasePointer}
      onPointerLeave={resetShowcasePointer}
      onPointerCancel={resetShowcasePointer}
    >
      <div className={styles.showcaseHeader}>
        <div className={styles.brand}>
          <svg
            className={styles.platformMark}
            viewBox="0 0 330 96"
            role="img"
            aria-label="TSS AI Platform"
          >
            <rect
              x="4"
              y="3"
              width="74"
              height="73"
              rx="5"
              fill="#a9e1ec"
              fillOpacity=".025"
              stroke="#58758e"
              strokeWidth="1.2"
            />
            <text
              x="41"
              y="58"
              textAnchor="middle"
              fill="#a9e1ec"
              fontFamily="Georgia, serif"
              fontSize="53"
            >
              T
            </text>
            <text
              x="99"
              y="46"
              fill="#f1f5ff"
              fontFamily="Arial, Helvetica, sans-serif"
              fontSize="43"
              fontWeight="700"
              letterSpacing="1"
            >
              TSS
            </text>
            <text
              x="215"
              y="49"
              fill="#9adce7"
              fontFamily="Arial, Helvetica, sans-serif"
              fontSize="45"
              fontWeight="300"
            >
              /
            </text>
            <text
              x="101"
              y="73"
              fill="#b8cde7"
              fontFamily="Arial, Helvetica, sans-serif"
              fontSize="16"
              fontWeight="700"
              letterSpacing="4"
            >
              AI PLATFORM
            </text>
          </svg>
        </div>
      </div>
      <div className={styles.story}>
        <div className={styles.eyebrow} lang="en">
          {english}
        </div>
        <h1 id="entry-title">{name}</h1>
        <p>{description}</p>
      </div>
      <div className={styles.artwork} aria-hidden="true">
        <div className={styles.visual}>
          <Artwork />
        </div>
      </div>
    </section>
  );
}
