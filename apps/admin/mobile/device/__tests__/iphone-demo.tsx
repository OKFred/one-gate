import { createRoot } from 'react-dom/client';
import { mobile } from '../../../locales/zh-CN/mobile';
import TheIphoneDemo from '../components/iphone/demo/TheIphoneDemo';

const m = (key: string) => mobile[('mobile.iphone.' + key) as keyof typeof mobile];
createRoot(document.querySelector('main')!).render(<TheIphoneDemo standalone m={m} />);
