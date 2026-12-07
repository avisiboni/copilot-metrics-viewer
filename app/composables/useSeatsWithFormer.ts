import type { Ref } from 'vue'
import { computed, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import type { Seat } from '@/model/Seat'
import { Options } from '@/model/Options'
import {
  formerSeatRecordToSeat,
  mergeCurrentAndFormerSeats,
  type FormerSeatRecord
} from '../../shared/utils/former-seats'

export function useSeatsWithFormer(
  currentSeats: Ref<Seat[]>,
  since: Ref<string | undefined>,
  until: Ref<string | undefined>
) {
  const route = useRoute()
  const formerSeats = ref<Seat[]>([])
  const formerLoading = ref(false)

  async function loadFormerSeats() {
    if (!since.value || !until.value) {
      formerSeats.value = []
      return
    }
    formerLoading.value = true
    try {
      const options = Options.fromRoute(route)
      const response = await $fetch<{ former: FormerSeatRecord[] }>('/api/seats-removed', {
        query: {
          ...options.toParams(),
          since: since.value,
          until: until.value
        }
      })
      formerSeats.value = (response.former || []).map(formerSeatRecordToSeat)
    } catch {
      formerSeats.value = []
    } finally {
      formerLoading.value = false
    }
  }

  const seatsWithFormer = computed(() =>
    mergeCurrentAndFormerSeats(currentSeats.value, formerSeats.value)
  )

  watch(
    () => [since.value, until.value, currentSeats.value.length],
    () => {
      void loadFormerSeats()
    },
    { immediate: true }
  )

  return {
    formerSeats,
    formerLoading,
    seatsWithFormer,
    loadFormerSeats
  }
}
