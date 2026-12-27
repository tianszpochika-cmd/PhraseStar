package com.englishflow.assessment.domain;

import java.text.Normalizer;
import java.util.*;
import java.util.regex.Pattern;

/** Allowlisted local lesson projection. No assessment answer-rule payloads. */
public record LocalPracticeSource(String edition,List<Lesson> courses,Course course,List<Prompt> writing) {
    public static final String VERSION="local-course-skills-v1";
    private static final Pattern WORD=Pattern.compile("[\\p{L}\\p{N}]+(?:'[\\p{L}\\p{N}]+)*");
    private static final Pattern COURSE=Pattern.compile("lab[.]practice[.][a-z0-9.-]{1,105}");

    public LocalPracticeSource {
        courses=List.copyOf(courses);
        writing=List.copyOf(writing);
        if(!VERSION.equals(edition) || courses.size()>400 || writing.size()!=18
                || courses.stream().map(Lesson::courseCode).distinct().count()!=courses.size()
                || course!=null && !courses.contains(new Lesson(course.courseCode,course.courseVersion,course.title,course.level)))
            throw invalid();
        for(int i=0;i<18;i++) {
            var prompt=writing.get(i);
            if(prompt.promptId!=i+1 || !prompt.level.equals(List.of("A1","A2","B1","B2","C1","C2").get(i/3))
                    || !prompt.mode.equals(List.of("TRANSLATE","IMITATE","CORRECT").get(i%3))) throw invalid();
        }
    }
    public record Lesson(String courseCode,long courseVersion,String title,String level) {
        public Lesson {
            if(!validCode(courseCode) || courseVersion<1 || courseVersion>9007199254740991L
                    || !plain(title,240) || !level.matches("[ABC][12]")) throw invalid();
        }
    }
    public record Segment(String text,String translation,String clipId,String contentDigest) {
        public Segment {
            if(!plain(text,1500) || !plain(translation,1500) || !clipId.matches("[a-f0-9]{64}")
                    || !contentDigest.matches("[a-f0-9]{64}")) throw invalid();
        }
    }
    public record Course(String courseCode,long courseVersion,String title,String level,List<Segment> segments) {
        public Course {
            segments=List.copyOf(segments);
            if(segments.size()!=3) throw invalid();
        }
    }
    public record Prompt(int promptId,String level,String mode,String prompt,String promptEn,
                         List<String> references,String tip,String tipEn,String promptPin) {
        public Prompt {
            references=List.copyOf(references);
            if(!plain(prompt,1100) || !plain(promptEn,1100) || !plain(tip,480) || !plain(tipEn,480)
                    || !promptPin.matches("[a-f0-9]{64}") || references.size()<2 || references.size()>5
                    || references.stream().anyMatch(text->!plain(text,480))
                    || references.stream().map(LocalPracticeSource::words).distinct().count()!=references.size())
                throw invalid();
        }
    }
    public Map<String,Object> view() {
        var value=new LinkedHashMap<String,Object>();
        value.put("edition",edition);
        value.put("courses",courses);
        if(course!=null) value.put("course",course);
        value.put("writing",writing);
        return Map.copyOf(value);
    }
    public static boolean validCode(String code) { return code!=null && COURSE.matcher(code).matches(); }
    private static boolean plain(String text,int limit) { return text!=null && !text.isBlank() && text.length()<=limit; }
    private static IllegalArgumentException invalid() { return new IllegalArgumentException("invalid local practice source"); }

    static List<String> words(String input) {
        var value=Normalizer.normalize(input,Normalizer.Form.NFKC).replace('’','\'').toLowerCase(Locale.ROOT);
        return WORD.matcher(value).results().map(m->m.group()).toList();
    }
    public static boolean matches(List<String> acceptable,String text) {
        var answer=words(text);
        return !answer.isEmpty() && acceptable.stream().anyMatch(item->words(item).equals(answer));
    }
}
