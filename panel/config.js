// Datos de conexión a Supabase.
// Se copian desde Supabase > Project Settings > API (o "Connect").
// La "anon / publishable key" es pública por diseño: la seguridad la dan
// las reglas RLS de supabase/schema.sql. NUNCA ponga aquí la service_role key.
export const SUPABASE_URL = "https://tkakdtztdqtxxqksuhdy.supabase.co";
export const SUPABASE_ANON_KEY = "sb_publishable_o_zPbsu4WdmlvfpzU8uHPQ_8I_EqJIW";

// Número de WhatsApp del negocio (se usa en la firma de los mensajes).
export const NEGOCIO = {
  nombre: "Gestión Empresarial-360",
  whatsapp: "323 859 3254",
};
