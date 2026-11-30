import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import type { Metadata } from 'next';
import { getSessionUser } from '@/lib/supabase-auth';
import { TEXTBOOK_FILES } from '@/lib/math/textbook-pages';
import TextbookReader from '@/components/math/textbook-reader';

interface TextbookPageProps {
  params: Promise<{ volumeId: string }>;
  searchParams: Promise<{ page?: string }>;
}

export async function generateMetadata({ params }: TextbookPageProps): Promise<Metadata> {
  const { volumeId } = await params;
  const file = TEXTBOOK_FILES[volumeId];
  return { title: file ? `${file.title} · 电子课本` : '电子课本' };
}

export default async function TextbookPage({ params, searchParams }: TextbookPageProps) {
  const session = await getSessionUser(await cookies());
  if (!session) redirect('/');

  const { volumeId } = await params;
  const file = TEXTBOOK_FILES[volumeId];
  if (!file) redirect('/');

  const { page } = await searchParams;
  const initialPage = Math.max(1, Number.parseInt(page ?? '1', 10) || 1);

  return <TextbookReader volumeId={volumeId} title={file.title} initialPage={initialPage} />;
}
