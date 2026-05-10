function randomInRange(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

export async function fetchMoskvorechieParts() {
  return [
    {
      supplier: 'moskvorechie',
      supplier_sku: 'M-1001',
      name: 'Тормозные колодки Bosch',
      base_price: randomInRange(2400, 2700),
      stock: randomInRange(2, 15)
    },
    {
      supplier: 'moskvorechie',
      supplier_sku: 'M-1002',
      name: 'Фильтр масляный Mann',
      base_price: randomInRange(650, 900),
      stock: randomInRange(4, 30)
    }
  ];
}

export async function fetchBergParts() {
  return [
    {
      supplier: 'berg',
      supplier_sku: 'B-3100',
      name: 'Амортизатор Sachs',
      base_price: randomInRange(4100, 4700),
      stock: randomInRange(1, 10)
    },
    {
      supplier: 'berg',
      supplier_sku: 'B-3200',
      name: 'Свечи зажигания NGK (комплект)',
      base_price: randomInRange(1800, 2200),
      stock: randomInRange(3, 25)
    }
  ];
}
