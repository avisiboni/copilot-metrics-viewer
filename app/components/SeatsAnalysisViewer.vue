<template>
  <div>
    <div class="tiles-container seat-filter-tiles">
      <v-card
        v-for="tile in seatFilterTiles"
        :key="tile.filter"
        variant="flat"
        :ripple="false"
        class="brand-kpi-card brand-kpi-card--interactive"
        :class="{ 'brand-kpi-card--active': seatFilter === tile.filter }"
        role="button"
        tabindex="0"
        :aria-pressed="seatFilter === tile.filter"
        @click="toggleSeatFilter(tile.filter)"
        @keydown.enter.prevent="toggleSeatFilter(tile.filter)"
        @keydown.space.prevent="toggleSeatFilter(tile.filter)"
      >
        <BrandKpiTooltip :text="tile.tooltip" />
        <v-card-item class="d-flex justify-center align-center">
          <div class="tiles-text">
            <div class="brand-kpi-card__label mb-1">{{ tile.title }}</div>
            <div class="brand-kpi-card__hint mb-2">{{ tile.subtitle }}</div>
            <p class="brand-kpi-card__value text-h4 mb-0">{{ tile.count }}</p>
            <div v-if="seatFilter === tile.filter" class="brand-kpi-card__hint mt-1">
              {{ t('seats.filterHint') }}
            </div>
          </div>
        </v-card-item>
      </v-card>
    </div>

    <BrandMonthlySeatInvoiceSection
      :seats="allSeats"
      :date-range="dateRange"
      show-chart
    />

    <v-card v-if="billing" flat class="pa-3 mb-2 brand-info-banner">
      <v-card-title class="text-h6">{{ t('seats.billingTitle') }}</v-card-title>
      <v-card-text>
        <v-row>
          <v-col cols="12" md="3"><strong>{{ t('seats.plan') }}</strong> {{ billing.plan_type || t('common.emDash') }}</v-col>
          <v-col cols="12" md="3"><strong>{{ t('seats.ideChat') }}</strong> {{ billing.ide_chat || t('common.emDash') }}</v-col>
          <v-col cols="12" md="3"><strong>{{ t('seats.platformChat') }}</strong> {{ billing.platform_chat || t('common.emDash') }}</v-col>
          <v-col cols="12" md="3"><strong>{{ t('seats.cli') }}</strong> {{ billing.cli || t('common.emDash') }}</v-col>
          <v-col cols="12" md="3"><strong>{{ t('seats.publicSuggestions') }}</strong> {{ billing.public_code_suggestions || t('common.emDash') }}</v-col>
          <v-col cols="12" md="3"><strong>{{ t('seats.seatManagement') }}</strong> {{ billing.seat_management_setting || t('common.emDash') }}</v-col>
          <v-col cols="12" md="3"><strong>{{ t('seats.totalSeats') }}</strong> {{ billing.seat_breakdown?.total ?? t('common.emDash') }}</v-col>
          <v-col cols="12" md="3"><strong>{{ t('seats.activeCycle') }}</strong> {{ billing.seat_breakdown?.active_this_cycle ?? t('common.emDash') }}</v-col>
        </v-row>
      </v-card-text>
    </v-card>

    <section class="brand-page-panel">
        <BrandTableShell :title="tableTitle">
          <template #toolbar>
            <v-chip
              v-if="seatFilter !== 'all'"
              size="small"
              closable
              class="brand-filter-chip"
              @click:close="seatFilter = 'all'"
            >
              {{ activeFilterLabel }}
            </v-chip>
            <v-btn
              variant="outlined"
              size="small"
              height="40"
              prepend-icon="mdi-microsoft-excel"
              :disabled="!displayedSeats.length || exportingExcel"
              :loading="exportingExcel"
              @click="exportSeatsExcel"
            >
              {{ t('seats.exportExcel') }}
            </v-btn>
          </template>
        <v-data-table
          :headers="headers"
          :items="displayedSeats"
          :items-per-page="10"
          density="comfortable"
          class="brand-data-table"
        >
          <template #item="{ item, index }">
            <tr :class="{ 'seat-row--removed': item.seat_removed }">
              <td>{{ index + 1 }}</td>
              <td>{{ item.login }}</td>
              <td>
                <v-chip
                  v-if="item.seat_removed"
                  variant="flat"
                  size="x-small"
                  class="brand-status-chip brand-status-chip--removed"
                  :title="t('seats.statusRemovedHint')"
                >
                  {{ t('seats.statusRemoved') }}
                </v-chip>
                <span v-else>{{ t('seats.statusAssigned') }}</span>
              </td>
              <td>
                <span v-if="item.email" class="brand-table-email">{{ item.email }}</span>
                <span v-else class="brand-credits-cell--na">{{ t('common.emDash') }}</span>
              </td>
              <td>{{ item.id }}</td>
              <td>{{ item.team }}</td>
              <td>{{ item.created_at }} {{ item.plan_type }}</td>
              <td>{{ item.last_activity_at || t('common.emDash') }}</td>
              <td>{{ item.last_activity_editor || t('common.emDash') }}</td>
            </tr>
          </template>
        </v-data-table>
        </BrandTableShell>
    </section>
  </div>
</template>

<script lang="ts">
import { defineComponent, ref, computed, onMounted, toRef } from 'vue';
import BrandTableShell from '@/components/BrandTableShell.vue';
import BrandMonthlySeatInvoiceSection from '@/components/BrandMonthlySeatInvoiceSection.vue';
import type { Seat } from '@/model/Seat';
import type { CopilotBillingSettings } from '../../shared/types/copilot-usage';
import { downloadSeatAnalyticsExcel } from '../../shared/utils/seat-analytics-excel';
import { useSeatsWithFormer } from '@/composables/useSeatsWithFormer';

export type SeatStatusFilter = 'all' | 'noshow' | 'inactive7' | 'inactive30' | 'removed';

function isNoshowSeat(seat: Seat): boolean {
  return !seat.last_activity_at;
}

function isInactive7Seat(seat: Seat, oneWeekAgo: Date): boolean {
  if (!seat.last_activity_at) return true;
  return new Date(seat.last_activity_at) < oneWeekAgo;
}

function isInactive30Seat(seat: Seat, thirtyDaysAgo: Date): boolean {
  if (!seat.last_activity_at) return true;
  return new Date(seat.last_activity_at) < thirtyDaysAgo;
}

function matchesSeatFilter(seat: Seat, filter: SeatStatusFilter, oneWeekAgo: Date, thirtyDaysAgo: Date): boolean {
  switch (filter) {
    case 'all':
      return true;
    case 'removed':
      return Boolean(seat.seat_removed);
    case 'noshow':
      return !seat.seat_removed && isNoshowSeat(seat);
    case 'inactive7':
      return !seat.seat_removed && isInactive7Seat(seat, oneWeekAgo);
    case 'inactive30':
      return !seat.seat_removed && isInactive30Seat(seat, thirtyDaysAgo);
  }
}

function sortSeatsByActivity(seats: Seat[]): Seat[] {
  return [...seats].sort((a, b) => {
    if (Boolean(a.seat_removed) !== Boolean(b.seat_removed)) {
      return a.seat_removed ? -1 : 1;
    }
    if (a.last_activity_at === null) return -1;
    if (b.last_activity_at === null) return 1;
    return new Date(a.last_activity_at) > new Date(b.last_activity_at) ? 1 : -1;
  });
}

export default defineComponent({
  name: 'SeatsAnalysisViewer',
  components: { BrandTableShell, BrandMonthlySeatInvoiceSection },
  props: {
    seats: {
      type: Array as () => Seat[],
      required: true,
      default: () => []
    },
    dateRange: {
      type: Object as () => { since?: string; until?: string },
      default: () => ({})
    }
  },
  setup(props) {
    const { t } = useAppI18n();
    const config = useRuntimeConfig();

    const billing = ref<CopilotBillingSettings | null>(null);
    const seatFilter = ref<SeatStatusFilter>('all');
    const exportingExcel = ref(false);

    const seatsProp = toRef(props, 'seats');
    const since = computed(() => props.dateRange?.since);
    const until = computed(() => props.dateRange?.until);
    const { seatsWithFormer, formerSeats, formerLoading } = useSeatsWithFormer(
      seatsProp,
      since,
      until
    );

    const assignedSeats = computed(() =>
      sortSeatsByActivity((props.seats || []).filter((seat) => !seat.seat_removed))
    );
    const allSeats = computed(() => sortSeatsByActivity(seatsWithFormer.value));
    const invoiceSeats = seatsWithFormer;
    const removedCount = computed(() => formerSeats.value.length);

    const activityCutoffs = computed(() => {
      const oneWeekAgo = new Date();
      const thirtyDaysAgo = new Date();
      oneWeekAgo.setDate(oneWeekAgo.getDate() - 7);
      thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
      return { oneWeekAgo, thirtyDaysAgo };
    });

    onMounted(async () => {
      try {
        const response = await $fetch<{ billing: CopilotBillingSettings | null }>('/api/billing');
        billing.value = response.billing;
      } catch {
        billing.value = null;
      }
    });

    const noshowSeats = computed(() =>
      assignedSeats.value.filter((seat) => isNoshowSeat(seat)).length
    );

    const unusedSeatsInSevenDays = computed(() => {
      const { oneWeekAgo } = activityCutoffs.value;
      return assignedSeats.value.filter((seat) => isInactive7Seat(seat, oneWeekAgo)).length;
    });

    const unusedSeatsInThirtyDays = computed(() => {
      const { thirtyDaysAgo } = activityCutoffs.value;
      return assignedSeats.value.filter((seat) => isInactive30Seat(seat, thirtyDaysAgo)).length;
    });

    const displayedSeats = computed(() => {
      const { oneWeekAgo, thirtyDaysAgo } = activityCutoffs.value;
      return allSeats.value.filter((seat) =>
        matchesSeatFilter(seat, seatFilter.value, oneWeekAgo, thirtyDaysAgo)
      );
    });

    const isTeamView = computed(() => config.public.scope?.includes('team') && config.public.githubTeam);
    const currentTeam = computed(() => config.public.githubTeam || '');

    const scope = computed(() => String(config.public.scope || ''));
    const teamScope = computed(() => {
      const translate = t.value;
      if (isTeamView.value) {
        return translate('seats.scopeToTeam', { team: currentTeam.value });
      }
      if (scope.value.includes('organization')) {
        return translate('seats.scopeInOrg');
      }
      if (scope.value.includes('enterprise')) {
        return translate('seats.scopeInEnt');
      }
      return translate('seats.scopeCurrentOrgEnt');
    });

    const seatFilterTiles = computed(() => [
      {
        filter: 'all' as const,
        title: t.value('seats.totalAssigned'),
        subtitle: isTeamView.value
          ? t.value('seats.subtitleAssignedTeam', { team: currentTeam.value })
          : t.value('seats.subtitleAssigned'),
        count: assignedSeats.value.length,
        tooltip: t.value('seats.tooltipTotal', { scope: teamScope.value })
      },
      {
        filter: 'noshow' as const,
        title: t.value('seats.assignedNeverUsed'),
        subtitle: t.value('seats.subtitleNeverUsed'),
        count: noshowSeats.value,
        tooltip: t.value('seats.tooltipNeverUsed')
      },
      {
        filter: 'inactive7' as const,
        title: t.value('seats.noActivity7'),
        subtitle: t.value('seats.subtitleNoUse7'),
        count: unusedSeatsInSevenDays.value,
        tooltip: t.value('seats.tooltipInactive', { days: 7 })
      },
      {
        filter: 'inactive30' as const,
        title: t.value('seats.noActivity30'),
        subtitle: t.value('seats.subtitleNoUse30'),
        count: unusedSeatsInThirtyDays.value,
        tooltip: t.value('seats.tooltipInactive', { days: 30 })
      },
      {
        filter: 'removed' as const,
        title: t.value('seats.removedInPeriod'),
        subtitle: t.value('seats.subtitleRemoved'),
        count: removedCount.value,
        tooltip: t.value('seats.tooltipRemoved')
      }
    ]);

    const filterLabels = computed<Record<SeatStatusFilter, string>>(() => ({
      all: t.value('seats.tableAll'),
      noshow: t.value('seats.tableNeverUsed'),
      inactive7: t.value('seats.tableNoActivity7'),
      inactive30: t.value('seats.tableNoActivity30'),
      removed: t.value('seats.tableRemoved')
    }));

    const tableTitle = computed(() =>
      seatFilter.value === 'all' ? t.value('seats.tableAll') : filterLabels.value[seatFilter.value]
    );

    const activeFilterLabel = computed(() => filterLabels.value[seatFilter.value]);

    const headers = computed(() => [
      { title: t.value('seats.colSerial'), key: 'serialNumber' },
      { title: t.value('seats.colLogin'), key: 'login' },
      { title: t.value('seats.colStatus'), key: 'status' },
      { title: t.value('seats.colEmail'), key: 'email' },
      { title: t.value('seats.colGithubId'), key: 'id' },
      { title: t.value('seats.colTeam'), key: 'team' },
      { title: t.value('seats.colAssigned'), key: 'created_at' },
      { title: t.value('seats.colLastActivity'), key: 'last_activity_at' },
      { title: t.value('seats.colLastEditor'), key: 'last_activity_editor' }
    ]);

    function toggleSeatFilter(filter: SeatStatusFilter) {
      seatFilter.value = seatFilter.value === filter ? 'all' : filter;
    }

    async function exportSeatsExcel() {
      if (!displayedSeats.value.length || exportingExcel.value) return
      exportingExcel.value = true
      try {
        await downloadSeatAnalyticsExcel(displayedSeats.value, {
          sheetName: t.value('seats.tableAll'),
          filterLabel: tableTitle.value,
          labels: {
            serial: t.value('seats.colSerial'),
            login: t.value('seats.colLogin'),
            status: t.value('seats.colStatus'),
            statusAssigned: t.value('seats.statusAssigned'),
            statusRemoved: t.value('seats.statusRemoved'),
            email: t.value('seats.colEmail'),
            name: t.value('users.colName'),
            githubId: t.value('seats.colGithubId'),
            team: t.value('seats.colTeam'),
            assignedAt: t.value('seats.colAssigned'),
            lastActivityAt: t.value('seats.colLastActivity'),
            lastActivityEditor: t.value('seats.colLastEditor'),
          },
        })
      } catch (err) {
        console.error('Failed to export seat analysis Excel', err)
      } finally {
        exportingExcel.value = false
      }
    }

    return {
      billing,
      allSeats,
      invoiceSeats,
      seatFilter,
      displayedSeats,
      seatFilterTiles,
      tableTitle,
      activeFilterLabel,
      headers,
      exportingExcel,
      formerLoading,
      exportSeatsExcel,
      toggleSeatFilter,
      isTeamView,
      currentTeam,
      t,
    };
  }
});
</script>

