import {fulfillmentStatuses, parseStockAllocation} from './sales-orders.ts';

export const shipmentActions = {
  prepare: '출고 준비 시작', register: '운송장 저장', dispatch: '택배사 인계 확인', deliver: '배송 완료 기록',
} as const;
export type ShipmentAction = keyof typeof shipmentActions;
export type FulfillmentState = ReturnType<typeof parseFulfillmentState>;
export const orderIdentifier = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

const expectedStatus = {prepare:'preparing', register:'preparing', dispatch:'shipped', deliver:'delivered'} as const;
const record = (value:unknown):Record<string,unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Invalid delivery data');
  return value as Record<string,unknown>;
};
const text = (value:unknown) => {
  if (typeof value !== 'string' || value.length > 2000) throw Error('Invalid delivery text');
  return value;
};
const integer = (value:unknown, minimum:number) => {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < minimum) throw Error('Invalid delivery quantity');
  return value;
};
function fulfillmentStatus(value: unknown) {
  if (typeof value !== 'string' || !Object.hasOwn(fulfillmentStatuses, value)) throw Error('Invalid delivery status');
  return value as keyof typeof fulfillmentStatuses;
}

export function parseFulfillmentState(value:unknown, orderId:string) {
  const raw = record(value);
  if (raw.order_id !== orderId || !orderIdentifier.test(orderId) || typeof raw.is_demo !== 'boolean' || !Array.isArray(raw.actions)) {
    throw Error('Invalid delivery data');
  }
  const actions = raw.actions.map((value:unknown):ShipmentAction => {
    if (typeof value !== 'string' || !Object.hasOwn(shipmentActions, value)) throw Error('Invalid delivery action');
    return value as ShipmentAction;
  });
  if (new Set(actions).size !== actions.length) throw Error('Duplicate delivery action');
  const shipment = raw.shipment === null ? null : record(raw.shipment);
  const item_count = integer(raw.item_count,1);
  return {
    order_id:orderId, number:text(raw.number), item_count,
    version:integer(raw.version,0), fulfillment_status:fulfillmentStatus(raw.fulfillment_status), is_demo:raw.is_demo,
    stock_allocation:raw.stock_allocation===undefined?undefined:parseStockAllocation(raw.stock_allocation,item_count),
    shipment:shipment && {
      id:text(shipment.id), carrier:text(shipment.carrier), tracking_number:text(shipment.tracking_number),
      status:fulfillmentStatus(shipment.status), quantity:integer(shipment.quantity,1),
    },
    actions,
  };
}

export function parseFulfillmentResult(value:unknown, orderId:string, action:ShipmentAction, previousVersion:number) {
  const state = parseFulfillmentState(value, orderId);
  if (state.version !== previousVersion+1 || state.fulfillment_status !== expectedStatus[action] ||
      action==='dispatch'&&state.stock_allocation!==undefined&&state.stock_allocation.status!=='deducted') {
    throw Error('Unconfirmed delivery result');
  }
  return state;
}
