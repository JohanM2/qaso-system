# Evaluación del pronóstico de demanda

Esta carpeta evalúa el motor de pronóstico de QASO SYSTEM (`src/prediccion/`) con **ventas reales** y lo compara
con el **promedio móvil**. El código que se evalúa es exactamente el que usa la aplicación para el pedido sugerido.

## Datos

- **Conjunto:** Online Retail II, UCI Machine Learning Repository —
  <https://archive.ics.uci.edu/dataset/502/online+retail+ii>
- **Cita:** Chen, D. (2012). *Online Retail II* [Dataset]. UCI Machine Learning Repository.
  <https://doi.org/10.24432/C5CG6D>
- **Licencia:** CC BY 4.0 (<https://creativecommons.org/licenses/by/4.0/>). Permite usar y redistribuir los datos
  citando la fuente. Los archivos de `datos/` son datos derivados (limpios y sumados por semana).
- **Qué es:** ventas de una tienda en línea de regalos del Reino Unido, del 1/12/2009 al 9/12/2011,
  1.067.371 líneas de factura en dos hojas de Excel.
- **Archivo original:** `datos/crudos/online_retail_II.xlsx`, 45.622.278 bytes,
  SHA-256 `bcbe73b35f5b7babf197fb0cb983a11f5d9ff929078d4aa53d171b1f2df2e980`.
  No se incluye en el repositorio por su tamaño; la huella prueba que es el mismo archivo.

## Cómo repetir la evaluación

Desde la carpeta `backend/`:

1. Descargar `online_retail_ii.zip` de la página de UCI y descomprimir `online_retail_II.xlsx` en
   `evaluacion/datos/crudos/`.
2. Ejecutar `npm run prediccion:preparar`. Comprueba la huella y las 1.067.371 filas, limpia los datos y escribe
   `datos/demanda_semanal.csv`, `datos/productos.csv` y `datos/preparacion.json`. Tarda unos 10 s.
3. Ejecutar `npm run prediccion:evaluar`. Tarda unos 20 s. Con `-- --muestra 200` hace una corrida corta de
   prueba, que queda en `resultados/muestra/`.

El cálculo es determinista: con los mismos datos da siempre las mismas cifras.

## Limpieza (`limpieza.ts`)

Las reglas se aplican en este orden. Cada una informa cuántas líneas quitó (ver `datos/preparacion.json`):

1. Copias del 1 al 9 de diciembre de 2010: la segunda hoja repite 22.523 filas de la primera.
2. Filas repetidas exactas (11.812).
3. Ventas que después se anularon: cada línea de anulación (factura C…) se empareja con la venta que anula
   (mismo cliente, producto y cantidad; la más reciente anterior) y se quitan las dos (6.402 ventas).
4. Facturas de anulación (C) y de ajuste contable (A).
5. Códigos que no son productos: portes, comisiones, cargos, ajustes manuales, vales y pruebas. El catálogo usa
   5 dígitos y, a veces, una o dos letras.
6. Cantidad o precio menor o igual a 0.
7. Ventas de la primera y la última semana, que están incompletas.

Quedan 965.923 ventas de 4.668 productos en 102 semanas (de lunes a domingo). Las semanas en que la tienda no
vendió nada (cierres del 28/12/2009 y del 27/12/2010) se quitan de las series.

## Diseño de la evaluación (`evaluacion.ts`)

- **Prueba:** las últimas 26 semanas, desde el 6/6/2011 (incluye la temporada de fin de año).
- **Productos:** 2.383, los que cumplen dos condiciones, ambas con información anterior a la prueba:
  - al menos 52 semanas desde su primera venta;
  - alguna venta en las 13 semanas previas.
- **Origen móvil:** en cada semana de la prueba el motor se vuelve a ejecutar completo solo con lo vendido hasta la
  semana anterior, y pronostica de 1 a 4 semanas. La prueba `prediccion_evaluacion.test.ts` comprueba que cambiar
  una venta futura no cambia los pronósticos anteriores.
- **Línea base:** promedio móvil con la ventana (4, 8 o 12 semanas) que mejor le fue en la misma validación.
- **Métricas:**
  - MAE;
  - MAPE, solo con las semanas con venta;
  - WAPE;
  - MASE (Hyndman y Koehler, 2006);
  - sesgo.
- **Estadística:** prueba de Wilcoxon de rangos con signo, pareada por producto.
- **Simulación de inventario:** política (R, S) con revisión semanal y entrega en 1 semana (supuesto), venta perdida
  y niveles de servicio de 80 % a 99 %.

## Resultados (`resultados/`)

- `evaluacion.txt`: informe completo (datos, diseño, tablas, Wilcoxon, simulación y limitaciones).
- `resumen.json`: todas las cifras.
- `metricas_por_producto.csv`: error de cada producto con el motor y con el promedio móvil.
- Gráficas para el documento de grado:
  - `grafica_mase_por_metodo.svg`;
  - `grafica_por_tipo_demanda.svg`;
  - `grafica_servicio_inventario.svg`;
  - `grafica_ejemplo_*.svg`.

Resultado principal (pronóstico a 1 semana, 2.383 productos):

| Método | MAE | MAPE | WAPE | MASE medio |
|---|---:|---:|---:|---:|
| Motor (elección automática) | 21,07 | 169,9 % | 69,9 % | 0,885 |
| Promedio móvil (ventana elegida) | 21,60 | 172,9 % | 71,7 % | 0,936 |

- **Error:** el motor se equivoca menos que el promedio móvil (MASE 5,5 % menor).
- **Significancia:** la diferencia es estadísticamente significativa (Wilcoxon, p < 0,0001), pero **pequeña**
  (efecto r = 0,13). El motor gana en 1.293 productos y pierde en 1.082.
- **Inventario:** a igual nivel de servicio, el motor necesita apenas 1,1 % a 1,4 % menos inventario.
- **Calibración:** ninguno de los dos métodos llega al nivel de servicio buscado. Con 95 % buscado se logró 89,5 %
  con el motor y 90,4 % con el promedio móvil, porque la fórmula normal subestima la variabilidad de la demanda
  irregular. Por eso la aplicación usa, para el stock de seguridad, la mayor entre la desviación dentro de la muestra
  y la de la validación (análisis de sensibilidad del informe, sección 8b). Esa decisión se tomó **después** de ver
  la prueba; el informe lo dice así.
