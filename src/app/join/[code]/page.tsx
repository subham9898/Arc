'use client';

import React, { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { createClient } from '@/utils/supabase/client';
import { Logo } from '@/components/Logo';

export default function JoinSquadPage() {
  const params = useParams();
  const router = useRouter();
  const supabase = createClient();

  const code = params?.code as string;
  const [loading, setLoading] = useState(true);
  const [statusMessage, setStatusMessage] = useState('Joining squad...');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    async function joinSquad() {
      if (!code) {
        setErrorMessage('Invalid invite code.');
        setLoading(false);
        return;
      }

      try {
        const {
          data: { user },
        } = await supabase.auth.getUser();

        if (!user) {
          // Redirect to login and return to this join URL
          router.replace(`/login?next=/join/${code}`);
          return;
        }

        setStatusMessage('Looking up squad...');

        // 1. Find squad by invite code
        const { data: squad, error: squadError } = await supabase
          .from('squads')
          .select('id, name')
          .eq('invite_code', code)
          .single();

        if (squadError || !squad) {
          setErrorMessage('Invalid or expired squad invite link.');
          setLoading(false);
          return;
        }

        setStatusMessage(`Joining ${squad.name}...`);

        // 2. Add user to squad_members (or upsert if already joined)
        const { error: joinError } = await supabase
          .from('squad_members')
          .upsert({
            squad_id: squad.id,
            user_id: user.id,
          });

        if (joinError) {
          throw joinError;
        }

        // 3. Success! Redirect to /squad
        router.replace('/squad');
      } catch (err: unknown) {
        console.error('Error joining squad:', err);
        setErrorMessage('Could not join squad. Please try again.');
        setLoading(false);
      }
    }

    joinSquad();
  }, [code, router, supabase]);

  return (
    <div className="flex-1 flex flex-col justify-center items-center min-h-screen bg-frost p-6 text-center max-w-mobile mx-auto w-full">
      <Logo size="md" />

      <div className="mt-8 bg-white rounded-2xl border border-card-border p-6 w-full shadow-sm">
        {loading ? (
          <div className="space-y-4">
            <div className="w-8 h-8 rounded-full border-2 border-accent border-t-transparent animate-spin mx-auto" />
            <p className="font-heading font-medium text-ink text-base">
              {statusMessage}
            </p>
          </div>
        ) : errorMessage ? (
          <div className="space-y-4">
            <div className="w-10 h-10 rounded-full bg-red-100 flex items-center justify-center mx-auto text-red-600">
              <svg
                className="w-5 h-5 stroke-current"
                viewBox="0 0 24 24"
                fill="none"
                strokeWidth="2"
              >
                <circle cx="12" cy="12" r="10" />
                <line x1="12" y1="8" x2="12" y2="12" />
                <line x1="12" y1="16" x2="12.01" y2="16" />
              </svg>
            </div>
            <h2 className="font-heading font-bold text-lg text-ink">
              Invitation Error
            </h2>
            <p className="text-sm text-ink-muted">
              {errorMessage}
            </p>
            <button
              type="button"
              onClick={() => router.push('/squad')}
              className="mt-2 w-full h-[44px] rounded-[12px] bg-accent text-white font-semibold text-sm"
            >
              Go to Squad
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
