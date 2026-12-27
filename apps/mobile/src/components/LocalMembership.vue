<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import { localCommerceCopy, localCommerceDate, localCommercePrice, localCommerceStatus } from '@englishflow/i18n/local-commerce'
import { localShop, validTrialCode, type Shop } from '../../../../packages/domain/src/local-commerce'
import { mobileApiClient } from '../api/client'
import { b10UiLocale as locale } from '../platform/b10-foundation'
import MobilePageHeader from './MobilePageHeader.vue'
const copy = computed(() => localCommerceCopy(locale.value))
const model = reactive<Shop<'member'>>({busy:false,pending:false})
const shop = localShop('member',model,(path,body,key) =>
  mobileApiClient.request(path, body ? {method:'POST',header:{'Idempotency-Key':key!}, data:body} : {}))
const activation = ref('')
const locked = computed(() => model.busy || !!model.error || !model.data)
const status = (value:string) => localCommerceStatus(copy.value,value)
function redeem() {
  if (locked.value || !validTrialCode(activation.value)) return
  const code = activation.value.trim()
  activation.value = ''
  void shop.submit({action:'REDEEM',activationCode:code})
}
onMounted(shop.refresh)
onBeforeUnmount(() => { activation.value = ''; shop.clear() })
</script>

<template>
  <view class="local-membership" data-local-membership>
    <MobilePageHeader page="not-open" tone="gold" :title="copy.heading" :show-settings="false" />
    <view class="trial-row">
      <text class="trial-label">{{ copy.label }}</text>
      <button data-commerce-refresh :disabled="model.busy" @click="shop.refresh()">{{ model.pending ? copy.retry : copy.reload }}</button>
    </view>
    <text class="trial-muted">{{ copy.disclaimer }}</text>
    <text v-if="model.error" role="alert" data-commerce-error>{{ copy[model.error] }}</text>
    <text v-else-if="model.busy" role="status">{{ copy.loading }}</text>
    <text v-else-if="model.receipt" role="status" data-commerce-receipt>
      {{ model.receipt.replayed ? copy.replay : copy.refreshed }} · {{ status(model.receipt.status) }}
    </text>
    <template v-if="model.data">
      <view class="trial-card">
        <text class="trial-title" :data-vip-active="model.data.vipActive">{{ model.data.vipActive ? copy.active : copy.free }}</text>
        <view v-if="model.data.sku" class="trial-row">
          <text>{{ copy.plan }} · {{ copy.price }} {{ localCommercePrice(model.data.sku.amountMinor,locale) }}</text>
          <button class="primary" :disabled="locked" data-commerce-create @click="shop.submit({action:'CREATE'})">{{ copy.order }}</button>
        </view>
        <text v-else>{{ copy.missingSku }}</text>
        <view class="trial-row">
          <input v-model="activation" password :maxlength="39" data-commerce-code :placeholder="copy.activation" :aria-label="copy.activation" />
          <button :disabled="locked || !validTrialCode(activation)" data-commerce-redeem @click="redeem">{{ copy.redeem }}</button>
        </view>
      </view>
      <view v-if="model.data.vipActive && model.data.sampleLesson === 'LOCAL_MEETING'" class="trial-card" data-commerce-lesson>
        <text class="trial-title">{{ copy.sample }}</text>
        <text class="sample-text">{{ copy.sampleBody }}</text>
      </view>
      <view class="trial-card">
        <text class="trial-title">{{ copy.orderList }}</text>
        <text v-if="!model.data.orders.length" class="trial-muted">{{ copy.empty }}</text>
        <view v-for="order in model.data.orders" :key="order.orderId" class="trial-record"
          :data-commerce-order="order.orderId" :data-order-status="order.status">
          <text>{{ status(order.status) }} · {{ localCommercePrice(order.amountMinor,locale) }}</text>
          <text class="trial-muted">{{ localCommerceDate(order.createdAt,locale) }} · {{ copy.detail }} {{ order.orderId }}</text>
          <view v-if="order.status === 'CREATED'" class="trial-row">
            <button :disabled="locked" class="primary" data-commerce-pay @click="shop.submit({action:'PAY',orderId:order.orderId})">{{ copy.pay }}</button>
            <button :disabled="locked" data-commerce-cancel @click="shop.submit({action:'CANCEL',orderId:order.orderId})">{{ copy.cancel }}</button>
          </view>
          <button v-if="order.status === 'PAID'" :disabled="locked" data-commerce-refund
            @click="shop.submit({action:'REFUND',orderId:order.orderId})">{{ copy.refund }}</button>
        </view>
      </view>
      <view class="trial-card">
        <text class="trial-title">{{ copy.grants }}</text>
        <text v-if="!model.data.entitlements.length" class="trial-muted">{{ copy.noGrant }}</text>
        <text v-for="item in model.data.entitlements" :key="item.entitlementId" class="trial-record" :data-trial-grant="item.status">
          {{ status(item.sourceType) }} · {{ status(item.status) }} · {{ copy.until }} {{ localCommerceDate(item.expiresAt,locale) }}
        </text>
      </view>
    </template>
  </view>
</template>

<style scoped lang="scss">
.local-membership,.trial-card,.trial-record { display:grid; min-width:0; grid-template-columns:minmax(0,1fr); gap:var(--v2-gap-md,1em); overflow-wrap:anywhere; }
.local-membership { margin-inline:auto; max-width:42rem; color:var(--v2-ink); line-height:1.5; }
.trial-row { display:flex; align-items:center; flex-wrap:wrap; gap:var(--v2-gap-sm,.65em); }
.trial-card { padding:var(--v2-pad-lg,1.2em); background:var(--v2-card); border:1px solid var(--v2-line); border-radius:var(--v2-radius-lg); }
.trial-record { border-top:1px solid var(--v2-line); padding-block-start:var(--v2-gap-md,1em); gap:var(--v2-gap-sm,.65em); }
.trial-title { font-size:var(--v2-text-lg,1.15em); font-weight:700; }
.trial-muted { color:var(--v2-mut); font-size:var(--v2-text-sm); }
.trial-label { color:var(--v2-brand); font-weight:600; }
.sample-text { white-space:pre-line; }
.local-membership button,.local-membership input { margin:0; box-sizing:border-box; min-height:2.8rem; max-width:100%; font:inherit; line-height:1.4; padding:.6em .85em; background:var(--v2-card); color:inherit; border:1px solid var(--v2-line); border-radius:var(--v2-radius-lg); }
.local-membership button { cursor:pointer; white-space:normal; justify-self:start; }
.local-membership input { flex:1 1 13rem; min-width:0; }
.local-membership button.primary { background:var(--v2-soft); border-color:var(--v2-brand); color:var(--v2-brand); font-weight:600; }
.local-membership :deep(.ios-nav.ios-nav)::before { animation:none; opacity:1; background:var(--ios-bg); }
.local-membership button::after { border:none; }
.local-membership button[disabled] { opacity:.55; }
</style>
