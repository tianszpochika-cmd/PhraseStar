<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive } from 'vue'
import { localCommerceCopy, localCommerceDate, localCommerceStatus } from '@englishflow/i18n/local-commerce'
import { localShop, type Shop } from '../../../../packages/domain/src/local-commerce'
import { authLocale as locale } from '../auth/i18n'
import { adminClient } from '../api/client'
const copy = computed(() => localCommerceCopy(locale.value))
const model = reactive<Shop<'staff'>>({busy:false,pending:false})
const shop = localShop('staff',model,(path,body,key) =>
  adminClient.request(path,{method:body?'POST':'GET',body,headers:key ? {'Idempotency-Key':key} : undefined,handleForbiddenLocally:true}))
const locked = computed(() => model.busy || !!model.error || !!model.receipt?.activationCode)
const status = (value:string) => localCommerceStatus(copy.value,value)
function clearCode() { model.receipt = undefined }
onMounted(shop.refresh)
onBeforeUnmount(shop.clear)
</script>

<template>
  <section class="view-stack sandbox" data-local-commerce>
    <el-space wrap>
      <h2>{{ copy.admin }}</h2>
      <el-tag type="warning">{{ copy.label }}</el-tag>
      <el-button :loading="model.busy" data-commerce-refresh @click="shop.refresh()">{{ model.pending ? copy.retry : copy.reload }}</el-button>
    </el-space>
    <el-alert :title="copy.disclaimer" type="info" :closable="false" show-icon />
    <el-alert v-if="model.error" :title="copy[model.error]" data-commerce-error type="warning" :closable="false" show-icon />
    <el-card v-if="model.receipt?.activationCode" shadow="never">
      <el-alert :title="copy.oneTime" type="warning" :closable="false" show-icon />
      <div class="row">
        <code data-issued-code>{{ model.receipt.activationCode }}</code>
        <el-button data-clear-issued @click="clearCode">{{ copy.close }}</el-button>
      </div>
    </el-card>
    <div v-else-if="model.receipt" role="status" data-commerce-receipt>
      {{ model.receipt.replayed ? copy.replay : copy.refreshed }} · {{ model.receipt.ref }} ·
      {{ model.receipt.matched === undefined ? status(model.receipt.status) : model.receipt.matched ? copy.matched : copy.mismatch }}
    </div>
    <template v-if="model.data">
      <el-card shadow="never">
        <template #header>
          <el-space wrap>
            <strong>{{ copy.codes }}</strong>
            <el-button v-if="!model.data.sku" type="primary" :disabled="locked" data-commerce-publish
              @click="shop.submit({action:'PUBLISH'})">{{ copy.publish }}</el-button>
            <el-button v-else type="primary" :disabled="locked" data-commerce-issue
              @click="shop.submit({action:'ISSUE'})">{{ copy.issue }}</el-button>
          </el-space>
        </template>
        <el-empty v-if="!model.data.codes.length" :description="copy.emptyCodes" />
        <div v-for="code in model.data.codes" :key="code.codeRef" :data-code-ref="code.codeRef" class="row">
          <code>{{ code.codeRef }}</code>
          <span>{{ status(code.status) }}</span>
          <span>{{ copy.until }} {{ localCommerceDate(code.expiresAt,locale) }}</span>
          <el-button v-if="code.status === 'AVAILABLE'" :disabled="locked" data-commerce-revoke
            @click="shop.submit({action:'REVOKE',codeRef:code.codeRef})">{{ copy.revoke }}</el-button>
        </div>
      </el-card>
      <el-card shadow="never">
        <template #header><strong>{{ copy.allOrders }}</strong></template>
        <el-empty v-if="!model.data.orders.length" :description="copy.empty" />
        <div v-for="order in model.data.orders" :key="order.orderId" :data-commerce-order="order.orderId" class="row">
          <code>{{ order.orderId }}</code>
          <span>{{ status(order.status) }}</span>
          <span>{{ localCommerceDate(order.createdAt,locale) }}</span>
          <el-button :disabled="locked" data-commerce-reconcile
            @click="shop.submit({action:'RECONCILE',orderId:order.orderId})">{{ copy.recheck }}</el-button>
        </div>
      </el-card>
    </template>
  </section>
</template>

<style scoped>
.sandbox .row { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between;
  gap:var(--el-component-size-small); padding-block:var(--el-card-padding); overflow-wrap:anywhere; }
.sandbox .row + .row { border-top:1px solid var(--admin-line); }
.sandbox code { color:var(--el-text-color-primary); user-select:all; }
</style>
