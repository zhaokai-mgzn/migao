-- V261 / issue #10463：库存时点解耦（订单生成占用、发货确认销量、裁剪后不可回补）
--
-- 三个标记列，均为「时间戳即事实」：
--   orders.stock_reserved_at   建单占用 SKU 库存的时刻（旧数据按 confirmed+ 状态回填）
--   orders.sales_confirmed_at  发货确认销量的时刻（旧数据按 confirmed+ 状态回填：旧口径在确认收款时已加销量）
--   order_items.material_consumed_at  该行已经裁剪/精裁报工的时刻（裁剪后库存不再回补）
-- 幂等：ADD COLUMN IF NOT EXISTS + 标记回填只动 NULL。

BEGIN;

ALTER TABLE orders ADD COLUMN IF NOT EXISTS stock_reserved_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS sales_confirmed_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE order_items ADD COLUMN IF NOT EXISTS material_consumed_at TIMESTAMP WITH TIME ZONE;

COMMENT ON COLUMN orders.stock_reserved_at IS
    '库存占用时刻（V261，issue #10463）：订单创建占用 SKU 库存时写入；NULL=尚未占用（老待付款单在确认收款/发货时补记）';
COMMENT ON COLUMN orders.sales_confirmed_at IS
    '销量确认时刻（V261，issue #10463）：发货确认销量时写入；NULL=尚未确认销量（收款本身不再写销量）';
COMMENT ON COLUMN order_items.material_consumed_at IS
    '材料裁剪时刻（V261，issue #10463）：裁剪/精裁报工后写入；非 NULL 的行在取消/作废时不回补 SKU 库存';

-- 老数据：confirmed 及之后的状态，旧口径已在「确认支付」时扣过库存并增加销量；
-- 打上标记后，新逻辑（建单占用 / 发货确认销量）不会对它们重复扣减或重复增加销量。
UPDATE orders
   SET stock_reserved_at = COALESCE(paid_at, updated_at, created_at),
       sales_confirmed_at = COALESCE(paid_at, updated_at, created_at)
 WHERE deleted = 0
   AND voided_at IS NULL
   AND status IN ('confirmed', 'producing', 'packed', 'shipped', 'completed')
   AND stock_reserved_at IS NULL;

-- 老数据：已经完成裁剪/精裁报工的行补上「已裁剪」标记。
UPDATE order_items oi
   SET material_consumed_at = x.first_cut_at
  FROM (
        SELECT op.order_item_id,
               MIN(COALESCE(op.done_at, op.updated_at, op.created_at)) AS first_cut_at
          FROM processing_position_operations op
          JOIN processing_orders po ON po.id = op.processing_order_id
         WHERE op.deleted = 0
           AND po.deleted = 0
           AND op.voided_at IS NULL
           AND po.voided_at IS NULL
           AND op.order_item_id IS NOT NULL
           AND op.status = 'done'
           AND (op.operation_name = '裁剪' OR op.operation_name LIKE '裁剪-%'
                OR op.operation_name = '精裁' OR op.operation_name LIKE '精裁-%')
         GROUP BY op.order_item_id
       ) x
 WHERE oi.id = x.order_item_id
   AND oi.deleted = 0
   AND oi.material_consumed_at IS NULL;

COMMIT;
