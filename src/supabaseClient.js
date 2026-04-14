import { createClient } from '@supabase/supabase-js';

const supabaseUrl = 'https://cxctvphxqnnqxmyffjgt.supabase.co';
const supabaseAnonKey = 'sb_publishable_3xBcSw6n4XfksxZQQCZAtw_--ssp5Jr';

export const supabase = createClient(supabaseUrl, supabaseAnonKey);