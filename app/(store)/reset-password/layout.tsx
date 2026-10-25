import type { Metadata } from 'next';
import { NO_INDEX } from '@/lib/seo';
export const metadata:Metadata={title:'Reset Your Password',robots:NO_INDEX,referrer:'no-referrer'};
export default function Layout({children}:{children:React.ReactNode}){return children;}
