-- Existing Supabase projects: run this migration to add barcode-based stock adjustments.

-- Increase or reduce stock by barcode. The UPDATE is atomic and cannot
-- reduce an inventory row below zero, even when multiple users act at once.
create or replace function public.adjust_product_stock_by_code(p_code text, p_amount numeric)
returns numeric
language plpgsql
security invoker
set search_path = ''
as $$
declare
  updated_quantity numeric;
begin
  if auth.uid() is null then
    raise exception 'Anmeldung erforderlich';
  end if;
  if p_code is null or length(trim(p_code)) = 0 then
    raise exception 'Kennnummer/Barcode fehlt';
  end if;
  if p_amount is null or p_amount = 0 then
    raise exception 'Die Änderungsmenge darf nicht 0 sein';
  end if;

  update public.products
     set quantity = quantity + p_amount, updated_at = now()
   where code = trim(p_code) and quantity + p_amount >= 0
   returning quantity into updated_quantity;

  if updated_quantity is not null then
    return updated_quantity;
  end if;
  if exists (select 1 from public.products where code = trim(p_code)) then
    raise exception 'Der Bestand kann nicht unter 0 reduziert werden';
  end if;
  raise exception 'Keine Produktkennung % gefunden', trim(p_code);
end;
$$;

grant execute on function public.adjust_product_stock_by_code(text, numeric) to authenticated;

