import { MinusOutlined, PlusOutlined } from '@ant-design/icons';
import { Button, Space } from 'antd';
import { useRef, useState } from 'react';
import styles from './annotationWorkspace.less';

export type ImageCanvasProps = {
  imageUrl: string;
  alt?: string;
};

// 图片加载、缩放和平移由图像画布统一处理；标注工具由具体任务提供。
export default function ImageCanvas({ imageUrl, alt = '当前待标注图片' }: ImageCanvasProps) {
  const [zoom, setZoom] = useState(1);
  const viewport = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; left: number; top: number } | undefined>(undefined);

  function changeZoom(next: number): void {
    setZoom(Math.max(0.5, Math.min(3, next)));
  }

  return (
    <div className={styles.imageCanvas}>
      <div className={styles.imageCanvasTools}>
        <Space size="small">
          <Button aria-label="缩小图片" icon={<MinusOutlined />} onClick={() => changeZoom(zoom - 0.25)} disabled={zoom <= 0.5} />
          <Button onClick={() => changeZoom(1)}>适应宽度</Button>
          <Button aria-label="放大图片" icon={<PlusOutlined />} onClick={() => changeZoom(zoom + 0.25)} disabled={zoom >= 3} />
          <span aria-live="polite">{Math.round(zoom * 100)}%</span>
        </Space>
      </div>
      <div
        ref={viewport}
        className={styles.imageCanvasViewport}
        onPointerDown={(event) => {
          if (event.pointerType === 'mouse' && event.button !== 0) return;
          const node = viewport.current;
          if (!node) return;
          drag.current = { x: event.clientX, y: event.clientY, left: node.scrollLeft, top: node.scrollTop };
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => {
          const node = viewport.current;
          if (!node || !drag.current) return;
          node.scrollLeft = drag.current.left - (event.clientX - drag.current.x);
          node.scrollTop = drag.current.top - (event.clientY - drag.current.y);
        }}
        onPointerUp={() => { drag.current = undefined; }}
        onPointerCancel={() => { drag.current = undefined; }}
      >
        <img src={imageUrl} alt={alt} draggable={false} style={{ width: `${zoom * 100}%` }} />
      </div>
    </div>
  );
}
