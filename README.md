# CICSA — Control de Egresos

Captura de gastos, caja, presupuesto, balance y conciliación con el SAT para comedores
industriales.

- `index.html` y `assets/` son toda la aplicación web (GitHub Pages, sin compilación).
- `servidor_cicsa.py` lee documentos con IA y el buzón de Gmail (Railway). No guarda datos.
- Los datos viven en Firestore y los archivos en Firebase Storage: ver
  [dónde se guarda cada cosa](docs/DONDE_SE_GUARDAN_LAS_FACTURAS.md).

Para trabajar en el código —cómo correrlo, las pruebas y cómo se publica— ver
[CLAUDE.md](CLAUDE.md).
