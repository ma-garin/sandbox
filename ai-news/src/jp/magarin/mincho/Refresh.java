package jp.magarin.mincho;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import java.time.LocalDate;

/** ウィジェットがある間だけ、1時間おきに新しい号を確かめる。今日の号があれば通信しない。 */
public class Refresh extends JobService {
    private static final int ID = 530;

    static void start(Context c) {
        JobScheduler s = c.getSystemService(JobScheduler.class);
        if (s.getPendingJob(ID) != null) return;
        s.schedule(new JobInfo.Builder(ID, new ComponentName(c, Refresh.class))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).setPeriodic(60 * 60 * 1000L).build());
    }

    static void stop(Context c) {
        c.getSystemService(JobScheduler.class).cancel(ID);
    }

    @Override
    public boolean onStartJob(JobParameters p) {
        if (Issue.date(Store.current(this)).compareTo(LocalDate.now().toString()) >= 0) return false;
        new Thread(() -> {
            Store.refresh(this);
            jobFinished(p, false);
        }).start();
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters p) {
        return false;
    }
}
