import { redirect } from 'next/navigation';
import { configured, verifiedActor } from '@/features/auth/model/session';
import { MicrosoftLogin } from '../view/login-view';

export default async function Login({ searchParams }: { searchParams: Promise<{ invalid?: string; cancelled?: string }> }) {
  const { invalid, cancelled } = await searchParams;
  if (await verifiedActor()) redirect('/');
  return <MicrosoftLogin invalid={Boolean(invalid)} cancelled={Boolean(cancelled)} ready={configured()}/>;
}
