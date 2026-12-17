import { PhysioSearchWorkbench } from '@/components/physio/physio-search-workbench';
import { isSupabaseConfigured } from '@/lib/supabase/config';

export default function HomePage() {
  const supabaseConfigured = isSupabaseConfigured();
  return <PhysioSearchWorkbench supabaseConfigured={supabaseConfigured} />;
}
