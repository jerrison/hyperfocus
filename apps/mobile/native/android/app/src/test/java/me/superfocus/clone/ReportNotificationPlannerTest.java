package me.superfocus.clone;

import static org.junit.Assert.assertEquals;

import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.Set;
import org.junit.Test;

public class ReportNotificationPlannerTest {

    @Test
    public void postsOnlyNotificationsThatWereNotDeliveredYet() {
        Set<String> delivered = new HashSet<>(Arrays.asList("notice-1"));
        Set<String> current = new LinkedHashSet<>(Arrays.asList("notice-1", "notice-2"));
        assertEquals(new HashSet<>(Collections.singletonList("notice-2")), ReportNotificationPlanner.idsToPost(delivered, current));
        assertEquals(new HashSet<>(Collections.singletonList("notice-1")), ReportNotificationPlanner.idsToPost(Collections.emptySet(), new HashSet<>(Collections.singletonList("notice-1"))));
    }

    @Test
    public void removesDeliveredNotificationsThatAreNoLongerUnread() {
        Set<String> delivered = new HashSet<>(Arrays.asList("notice-1", "notice-2"));
        Set<String> current = new HashSet<>(Collections.singletonList("notice-2"));
        assertEquals(new HashSet<>(Collections.singletonList("notice-1")), ReportNotificationPlanner.staleIds(delivered, current));
        assertEquals(delivered, ReportNotificationPlanner.staleIds(delivered, Collections.emptySet()));
        assertEquals(Collections.emptySet(), ReportNotificationPlanner.staleIds(Collections.emptySet(), current));
    }

    @Test
    public void keepsCurrentIdsAsDelivered() {
        Set<String> delivered = new HashSet<>(Arrays.asList("notice-1"));
        Set<String> current = new LinkedHashSet<>(Arrays.asList("notice-1", "notice-2"));
        assertEquals(current, ReportNotificationPlanner.nextDelivered(delivered, current));
        assertEquals(Collections.emptySet(), ReportNotificationPlanner.nextDelivered(delivered, Collections.emptySet()));
    }
}
