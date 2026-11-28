-- Shopee pela API oficial de afiliados. Só acrescenta um valor ao enum:
-- nenhuma linha muda, nada é removido.
ALTER TYPE "StoreAdapter" ADD VALUE IF NOT EXISTS 'SHOPEE';
