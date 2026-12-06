import { App } from 'antd';

export function useSaveNotification() {
  const { message } = App.useApp();
  return {
    saved: (done: boolean) => {
      void message.success({ key: 'annotation-save', content: done ? '标注已完成并保存' : '草稿已保存', duration: 3 });
    },
    preview: () => {
      void message.info({ key: 'annotation-save', content: '试标预览，不会写入任务结果', duration: 3 });
    },
  };
}
