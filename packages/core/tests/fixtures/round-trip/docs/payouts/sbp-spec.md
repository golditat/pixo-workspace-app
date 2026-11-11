---
title: Спецификация выплат через СБП
type: spec
owner: maria-smirnova
status: active
tags: [выплаты, sbp]
---
# Выплаты через СБП

## Поток выплаты

```mermaid
sequenceDiagram
    Заказчик->>Pixo: Подписал акт
    Pixo->>Банк: Выплата
```

![[payout-calculator.artifact]]

Задачи: [[TASK-0142]], [[TASK-0143]].
