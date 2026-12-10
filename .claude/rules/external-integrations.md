---
paths:
  - 'docs/integrations/**'
  - '**/delivery/**'
  - '**/payments/**'
  - '**/*pedidosya*'
  - '**/*neonet*'
  - 'sushimon-api/src/pedidosya/**'
---

# Reglas: external-integrations

- **PedidosYa Courier (F29): SOLO modalidad TEST, sin modo MOCK** (ADR-0038, `docs/integrations/pedidosya/security.md`). Se consume la API oficial (`v3.json`) únicamente desde `sushimon-api/src/pedidosya`; nunca `isTest:false`, producción ni datos reales; toda llamada externa necesita autorización explícita del propietario. No inventar endpoints, payloads ni estados: solo los del contrato oficial.
- **Neonet y WhatsApp:** pendientes de documentación y credenciales; no inventar endpoints, payloads ni estados. Siempre tras interfaz (`PaymentGateway`…) con adaptador mock explícito mientras no haya sandbox.
- Idempotencia, reintentos acotados (nunca reintentar operaciones que crean o cambian estado), verificación de webhooks, auditoría de eventos externos.
- Estados documentales: PLANNED, AWAITING_DOCUMENTATION, AWAITING_SANDBOX, MOCK_READY, IN_DEVELOPMENT, SANDBOX_VERIFIED, PRODUCTION_APPROVED; PedidosYa Courier = `TEST_ONLY`.
