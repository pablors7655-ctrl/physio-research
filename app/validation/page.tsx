import { HumanValidationPanel } from '@/components/physio/human-validation-panel';
import { isSupabaseConfigured } from '@/lib/supabase/config';

export default function ValidationPage() {
  const supabaseConfigured = isSupabaseConfigured();
  return <HumanValidationPanel supabaseConfigured={supabaseConfigured} />;
}
