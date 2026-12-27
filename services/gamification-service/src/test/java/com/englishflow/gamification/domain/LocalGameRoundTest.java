package com.englishflow.gamification.domain;

import java.util.ArrayList;
import java.util.List;
import java.util.stream.IntStream;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class LocalGameRoundTest {
    private final List<LocalGameRound.Card> deck = IntStream.range(0,10).mapToObj(n ->
            new LocalGameRound.Card("local.en." + n, "word" + n, "meaning" + n, "Read the agenda before the meeting starts.")).toList();

    private LocalGameRound start(String mode) {
        return LocalGameRound.start("round_"+"1".repeat(32),mode,"test",17L,1000);
    }

    @SuppressWarnings("unchecked")
    private List<String> labels(LocalGameRound round) {
        var questions = (java.util.Map<String,Object>)round.view(deck,1000).get("challenge");
        assertFalse(questions.containsKey("expected") || questions.containsKey("correction"));
        return (List<String>) questions.get("labels");
    }

    @Test
    void repeatedWordsCanUseEitherDistinctIndexButNeverReuseAnIndex() {
        var round = start("SENTENCE_TRAIN");
        List<String> parts = labels(round);
        assertEquals(2, parts.stream().filter("the"::equals).count());
        int a=parts.indexOf("the")+1, b=parts.lastIndexOf("the")+1;
        String before = parts.indexOf("Read")+1 + ",";
        String after = "," + (parts.indexOf("meeting starts.")+1);
        String middle = "," + (parts.indexOf("agenda before")+1) + ",";
        assertEquals(1,round.move("ANSWER",before+a+middle+b+after,1200,deck).correct());
        assertEquals(1,round.move("ANSWER",before+b+middle+a+after,1200,deck).correct());
        assertThrows(IllegalArgumentException.class,()-> round.move("ANSWER",before+b+middle+b+after,1200,deck));
    }

    @Test
    void restartRebuildsTheSamePositionWithoutReusingOneAnswerPermutationForTheWholeRound() {
        int diverse = 0;
        for (long seed=0; seed<48; seed++) {
            var round = LocalGameRound.start("round_"+"2".repeat(32),"WORD_DEFENSE","test",seed,1000);
            var answers = new java.util.HashSet<Integer>();
            for (int i=0;i<3;i++) {
                var first = round.view(deck,1300+i*10);
                assertEquals(first,round.view(deck,1300+i*10));
                var challenge = (java.util.Map<?,?>)first.get("challenge");
                var choice = ((List<?>)challenge.get("labels")).indexOf(
                        challenge.get("instruction").toString().replace("meaning","word")) + 1;
                answers.add(choice);
                round = round.move("ANSWER",String.valueOf(choice),1301+i*10,deck)
                        .move("NEXT",null,1302+i*10,deck);
            }
            assertEquals(3,round.correct());
            if (answers.size()>1) diverse++;
        }
        assertTrue(diverse >= 35);
    }

    @Test
    void pauseAndExpiryUseServerTimeAndNeverCreditLateAnswers() {
        var round = start("WORD_DEFENSE");
        var paused = round.move("PAUSE",null,2100,deck);
        assertFalse(paused.view(deck,3000).containsKey("challenge"));
        assertThrows(IllegalStateException.class, () -> paused.move("ANSWER","1",3100,deck));
        var resumed = paused.move("RESUME",null,12100,deck);
        assertFalse(resumed.move("ANSWER","1",31000,deck).late());
        assertTrue(resumed.move("ANSWER","1",31001,deck).late());
        assertEquals(0,resumed.move("ANSWER","1",31001,deck).correct());
        assertTrue(paused.over(122101));
        assertThrows(IllegalStateException.class,()->paused.move("RESUME",null,122101,deck));
    }

    @Test
    void noAnswerBeforeSubmitAndNoClientSettlement() {
        for (var mode : StudyChallenge.CODES) {
            var round = start(mode);
            var view = round.view(deck,1000);
            assertFalse(view.containsKey("feedback") || view.containsKey("seed") || view.containsKey("xp"));
            assertThrows(IllegalStateException.class, () -> round.awarded(30));
            assertThrows(IllegalStateException.class, () -> round.move("NEXT",null,1000,deck));
            assertTrue(round.move("ABANDON",null,1010,deck).over(1010));
        }
    }

    @Test
    void aCompleteRoundUsesTheExistingPracticeCreditAndCannotBeReopened() {
        var round = start("SENTENCE_TRAIN");
        for (int n=0;n<3;n++) {
            var blocks = new ArrayList<>(labels(round));
            List<String> answer = new ArrayList<>();
            for (String chunk : List.of("Read","the","agenda before","the","meeting starts.")) {
                int position = blocks.indexOf(chunk);
                answer.add(Integer.toString(position + 1));
                blocks.set(position, "");
            }
            var feedback = round.move("ANSWER",String.join(",",answer),1100+n*100L,deck);
            assertTrue(feedback.view(deck,1150+n*100L).containsKey("feedback"));
            round=feedback.move("NEXT",null,1160+n*100L,deck);
        }
        assertTrue(round.passed());
        var result = round.awarded(new CompletionRuleCatalog().localPracticeXp());
        assertEquals(30,result.xp());
        assertThrows(IllegalStateException.class,()->result.awarded(30));
        assertThrows(IllegalStateException.class,()->result.move("RESUME",null,2000,deck));
    }
}
