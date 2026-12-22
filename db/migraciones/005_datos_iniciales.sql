INSERT INTO roles (id_rol, nombre) VALUES
  (1, 'ADMIN'),
  (2, 'BODEGA'),
  (3, 'CONSULTA');

INSERT INTO empresas (id_empresa, nombre) VALUES (1, 'Empresa principal');

INSERT INTO bodegas (id_empresa, codigo, nombre) VALUES (1, 'PRINCIPAL', 'Bodega principal');

INSERT INTO unidades (id_empresa, nombre) VALUES
  (1, 'Unidades'), (1, 'Kilogramos'), (1, 'Gramos'), (1, 'Toneladas'), (1, 'Litros'),
  (1, 'Mililitros'), (1, 'Metros'), (1, 'Centímetros'), (1, 'Metros Cuadrados'),
  (1, 'Metros Cúbicos'), (1, 'Piezas'), (1, 'Cajas'), (1, 'Paquetes'), (1, 'Docenas');

INSERT INTO grupos (id_empresa, nombre) VALUES
  (1, 'Materia Prima'), (1, 'Producto Terminado'), (1, 'Producto en Proceso'), (1, 'Herramientas'),
  (1, 'Consumibles'), (1, 'Repuestos'), (1, 'Equipos'), (1, 'Suministros'), (1, 'Empaques'),
  (1, 'Químicos'), (1, 'General');
