package me.superfocus.clone;

import static org.junit.Assert.assertEquals;

import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.Set;
import org.junit.Test;

public class ReminderSchedulerTest {

    @Test
    public void movesTheStoredIdToTheNextOccurrence() {
        Set<String> current = new HashSet<>(Arrays.asList("block-1:2026-12-27", "block-2:2026-12-27"));
        Set<String> next = ReminderScheduler.nextReminderIds(current, "block-1:2026-12-27", "block-1:2026-12-28");
        assertEquals(new HashSet<>(Arrays.asList("block-1:2026-12-28", "block-2:2026-12-27")), next);
    }

    @Test
    public void dropsTheStoredIdWhenNoNextOccurrenceExists() {
        Set<String> current = new HashSet<>(Collections.singletonList("block-1:2026-12-27"));
        Set<String> next = ReminderScheduler.nextReminderIds(current, "block-1:2026-12-27", null);
        assertEquals(Collections.emptySet(), next);
    }

    @Test
    public void cancelsSnoozedAlarmsForDeletedBlocks() {
        Set<String> snoozed = new HashSet<>(Arrays.asList("block-1:2026-12-27", "block-2:2026-12-27"));
        Set<String> active = new HashSet<>(Collections.singletonList("block-1"));
        assertEquals(
            new HashSet<>(Collections.singletonList("block-2:2026-12-27")),
            ReminderScheduler.snoozedIdsForDeletedBlocks(snoozed, active, true)
        );
        assertEquals(snoozed, ReminderScheduler.snoozedIdsForDeletedBlocks(snoozed, Collections.emptySet(), true));
        assertEquals(Collections.emptySet(), ReminderScheduler.snoozedIdsForDeletedBlocks(snoozed, Collections.emptySet(), false));
    }

    @Test
    public void cancelsSnoozedAlarmsOnlyForIdsNoLongerScheduled() {
        Set<String> previous = new HashSet<>(Arrays.asList("block-1:2026-12-27", "block-2:2026-12-27"));
        Set<String> scheduled = new HashSet<>(Collections.singletonList("block-1:2026-12-27"));
        assertEquals(
            new HashSet<>(Collections.singletonList("block-2:2026-12-27")),
            ReminderScheduler.snoozedIdsToCancel(previous, scheduled)
        );
        assertEquals(previous, ReminderScheduler.snoozedIdsToCancel(previous, Collections.emptySet()));
    }
}
