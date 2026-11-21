package vn.phufamily.ottchat;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class NotificationChannelRulesTest {
    private static int importanceOf(String id) {
        for (NotificationChannelRules.Channel channel : NotificationChannelRules.ALL) {
            if (channel.id.equals(id)) return channel.importance;
        }
        return -1;
    }

    @Test
    public void hasTheFiveChannelsTheServerNames() {
        assertEquals(5, NotificationChannelRules.ALL.size());
        for (String id : new String[] {"messages", "mentions", "social", "calls", "reactions"}) {
            assertTrue(id, NotificationChannelRules.isKnown(id));
        }
    }

    @Test
    public void importanceIsChosenOnceSoItIsPinned() {
        assertEquals(NotificationChannelRules.IMPORTANCE_HIGH, importanceOf("messages"));
        assertEquals(NotificationChannelRules.IMPORTANCE_HIGH, importanceOf("mentions"));
        assertEquals(NotificationChannelRules.IMPORTANCE_DEFAULT, importanceOf("social"));
        assertEquals(NotificationChannelRules.IMPORTANCE_LOW, importanceOf("reactions"));
        assertEquals(NotificationChannelRules.IMPORTANCE_HIGH, importanceOf("calls"));
    }

    @Test
    public void refusesAnyOtherId() {
        assertFalse(NotificationChannelRules.isKnown(null));
        assertFalse(NotificationChannelRules.isKnown(""));
        assertFalse(NotificationChannelRules.isKnown("Messages"));
        assertFalse(NotificationChannelRules.isKnown("general"));
    }
}
