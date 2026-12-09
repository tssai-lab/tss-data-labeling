import { ArrowRightOutlined } from '@ant-design/icons';
import { Helmet } from '@umijs/max';
import styles from '@/components/PlatformEntry/index.module.less';
import PlatformShowcase from '@/components/PlatformEntry/Showcase';

export default function SecurityEntry() {
  return (
    <main className={styles.page}>
      <Helmet>
        <title>智能体安全平台 · TSS AI</title>
      </Helmet>
      <PlatformShowcase platform="security" />
      <section className={styles.securityAction} aria-label="安全平台入口">
        <a href={process.env.AGENT_SECURITY_URL}>
          进入安全平台 <ArrowRightOutlined aria-hidden="true" />
        </a>
      </section>
    </main>
  );
}
