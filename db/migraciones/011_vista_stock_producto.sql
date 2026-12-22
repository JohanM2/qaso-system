CREATE OR REPLACE SQL SECURITY INVOKER VIEW v_stock_producto AS
SELECT p.id_empresa,
       p.id_producto,
       p.codigo,
       p.nombre,
       p.stock_minimo,
       p.activo,
       COALESCE(s.stock, 0) AS stock
FROM productos p
LEFT JOIN (
  SELECT m.id_empresa,
         m.id_producto,
         SUM(CASE WHEN m.tipo IN ('INGRESO','AJUSTE_POSITIVO','TRASLADO_ENTRADA')
                  THEN m.cantidad ELSE -m.cantidad END) AS stock
  FROM movimientos m
  GROUP BY m.id_empresa, m.id_producto
) s ON s.id_empresa = p.id_empresa AND s.id_producto = p.id_producto;
