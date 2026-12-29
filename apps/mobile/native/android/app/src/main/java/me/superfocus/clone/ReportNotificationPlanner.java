package me.superfocus.clone;

import java.util.LinkedHashSet;
import java.util.Set;

public final class ReportNotificationPlanner {

    private ReportNotificationPlanner() {}

    public static Set<String> staleIds(Set<String> delivered, Set<String> current) {
        Set<String> stale = new LinkedHashSet<>(delivered);
        stale.removeAll(current);
        return stale;
    }

    public static Set<String> idsToPost(Set<String> delivered, Set<String> current) {
        Set<String> toPost = new LinkedHashSet<>(current);
        toPost.removeAll(delivered);
        return toPost;
    }

    public static Set<String> nextDelivered(Set<String> delivered, Set<String> current) {
        return new LinkedHashSet<>(current);
    }
}
