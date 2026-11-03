---
title: Обзор архитектуры
type: spec
owner: ivan-petrov
status: active
tags: [архитектура]
---
# Обзор архитектуры платформы

Бэкенд — `pixo-backend`, фронтенд — `pixo-frontend`. Деньги проходят через провайдера выплат, выбор — в [[ADR-007-payout-provider]].

```mermaid
flowchart LR
    Front[Фронтенд] --> API[API]
    API --> DB[(База)]
    API --> Payouts[Провайдер выплат]
```

Подробнее о сделках — [[safe-deal/spec]], о выплатах — [[sbp-spec]].
