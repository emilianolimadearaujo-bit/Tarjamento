# Programa Memória Viva — Tarjamento e Anonimização Documental (UEMG / FAE-UFMG)

Sistema editorial-arquivístico **100% local no navegador (`client-side`)** para curadoria, revisão humana, tarjamento irreversível, anonimização padronizada e emissão de **Certidão Técnica de Tarjamento e Anonimização** em conformidade com a **LGPD** (Lei nº 13.709/2018), a **LAI** (Lei nº 12.527/2011) e o **ECA** (Lei nº 8.069/1990).

Nenhum documento, imagem, texto ou metadado é enviado a servidores externos.

## Créditos e Autoria

- **Concepção e desenvolvimento:** Emiliano Lima de Araújo
- **Contexto institucional:** Projeto Memória Viva e Formação Docente Antirracista (UEMG Divinópolis / FAE-UFMG) — Licenciatura em História

## Formatos Suportados

- **Documentos Office e OpenDocument:** `.docx`, `.doc`, `.rtf`, `.xlsx`, `.xls`, `.csv`, `.pptx`, `.odt`, `.ods`, `.odp`
- **PDF com rasterização seletiva irreversível e salto direto por página:** `.pdf`
- **Imagens com rotação 90° em resolução nativa, OCR local (`tesseract.js`, `por`), queima irreversível e remoção de EXIF/IPTC/XMP/GPS:** `.jpg`, `.jpeg`, `.png`, `.webp`, `.bmp`
- **Texto estruturado:** `.txt`, `.md`, `.html`

## Especificação Oficial

Consulte [`SPEC.md`](./SPEC.md) antes de realizar qualquer alteração no sistema. O documento detalha a arquitetura em `src/`, o catálogo normativo vigente, o contrato da Certidão Técnica, a **Lista de Regressões Proibidas** e o protocolo obrigatório de validação.

## Comandos

```bash
# Instalar dependências
npm install

# Servidor de desenvolvimento (porta 3000)
npm run dev

# Verificação de tipos TypeScript
npm run lint

# Executar a suíte completa de testes automatizados (node:test)
npm test

# Validação completa (lint + testes)
npm run check

# Build de produção
npm run build
```